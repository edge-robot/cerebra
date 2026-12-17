/**
 * The "Build Assistant" page: the builder's step cards beside Bob's existing
 * chat (tasks-002 task-8, story-022, ADR D13). Pattern: container component.
 * The robot's record is read again after every chat answer and before every
 * confirmation, because chat and view write the same record (ADR D11).
 */
import {
    ChangeDetectionStrategy,
    ChangeDetectorRef,
    Component,
    DestroyRef,
    OnInit,
    inject,
} from "@angular/core";
import {takeUntilDestroyed} from "@angular/core/rxjs-interop";
import {HttpErrorResponse} from "@angular/common/http";
import {NgTemplateOutlet} from "@angular/common";
import {
    ActivatedRoute,
    NavigationEnd,
    Router,
    RouterOutlet,
} from "@angular/router";
import {
    EMPTY,
    Observable,
    Subject,
    Subscription,
    catchError,
    debounceTime,
    filter,
    map,
    of,
    switchMap,
    take,
    tap,
} from "rxjs";
import {ChatService} from "../shared/services/chat.service";
import {RosService} from "../shared/services/ros-service/ros.service";
import {VoiceAssistantService} from "../shared/services/voice-assistant.service";
import {Chat, ChatDto} from "../shared/types/chat.class";
import {describeRequestError} from "../shared/util/request-error";
import {
    BuildAssistantService,
    BuildCard,
    BuildErrorComponent,
    BuildState,
} from "./build-assistant.service";

/** Time after the last chunk of an answer before the record is read again. */
export const CHAT_REFRESH_DELAY_MS = 700;

@Component({
    selector: "app-build-assistant",
    templateUrl: "./build-assistant.component.html",
    styleUrls: ["./build-assistant.component.scss"],
    changeDetection: ChangeDetectionStrategy.Eager,
    imports: [RouterOutlet, NgTemplateOutlet],
})
export class BuildAssistantComponent implements OnInit {
    private readonly buildAssistant = inject(BuildAssistantService);
    private readonly chatService = inject(ChatService);
    private readonly voiceAssistantService = inject(VoiceAssistantService);
    private readonly rosService = inject(RosService);
    private readonly route = inject(ActivatedRoute);
    private readonly router = inject(Router);
    private readonly destroyRef = inject(DestroyRef);
    private readonly changeDetector = inject(ChangeDetectorRef);

    state: BuildState | null = null;
    /** The last read failed; what is shown may be out of date. */
    readError: string | null = null;
    writeError: string | null = null;
    chatError: string | null = null;
    /** True while a start or confirmation is on its way. */
    busy = false;
    chatReady = false;
    /** Keys of pictures that failed, by image id and book version. */
    readonly failedImages = new Set<string>();

    /** false cancels a running read, so an old answer cannot undo a write. */
    private readonly reads = new Subject<boolean>();
    private chatLookup?: Subscription;
    /** A chat answer arrived during a write, whose reply may predate it. */
    private missedRefresh = false;

    ngOnInit(): void {
        this.reads
            .pipe(
                switchMap((read) =>
                    read
                        ? this.buildAssistant.state().pipe(
                              tap((state) => this.apply(state)),
                              catchError((error) => {
                                  this.showReadError(error);
                                  return EMPTY;
                              }),
                          )
                        : EMPTY,
                ),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe();
        this.rosService.chatMessageReceiver$
            .pipe(
                filter(
                    (message) =>
                        !message.is_user &&
                        message.chat_id === this.routeParam("chatUuid"),
                ),
                debounceTime(CHAT_REFRESH_DELAY_MS),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(() => this.refresh());
        // The menu link leads back to the bare route, which has no chat.
        this.router.events
            .pipe(
                filter((event) => event instanceof NavigationEnd),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe(() => this.ensureChat());
        this.refresh();
    }

    /** Reads the record again; a running write delivers its own state. */
    refresh(): void {
        if (this.busy) {
            this.missedRefresh = true;
            return;
        }
        this.reads.next(true);
    }

    get bobAvailable(): boolean {
        return this.state?.bobId != null && !this.hasError("bob");
    }

    /** False when the record itself is unreadable: then nothing is claimed. */
    get progressKnown(): boolean {
        // An error naming no component may be the record itself, so "not
        // started" is not believed while there is one.
        const started = this.state?.started;
        return (
            started !== null &&
            !this.hasError("progress") &&
            (started === true || !this.hasError("general"))
        );
    }

    get finished(): boolean {
        const state = this.state;
        return (
            state != null &&
            state.started === true &&
            state.next == null &&
            state.errors.every((e) => e.component === "bob")
        );
    }

    get canWrite(): boolean {
        return !this.busy && !this.readError && this.progressKnown;
    }

    hasError(component: BuildErrorComponent): boolean {
        return (
            this.state?.errors.some((e) => e.component === component) === true
        );
    }

    imageUrl(card: BuildCard): string | null {
        return card.imageId
            ? this.buildAssistant.imageUrl(
                  card.imageId,
                  this.state?.sourceCommit ?? null,
              )
            : null;
    }

    /** Failures are kept per book version: a new version may load again. */
    imageKey(card: BuildCard): string {
        return `${card.imageId}@${this.state?.sourceCommit?.slice(0, 8) ?? ""}`;
    }

    imageFailed(card: BuildCard): boolean {
        return this.failedImages.has(this.imageKey(card));
    }

    markImageFailed(card: BuildCard): void {
        this.failedImages.add(this.imageKey(card));
    }

    /** Started, but Bob is missing: /start is idempotent and retries it. */
    get canRetryBob(): boolean {
        return (
            this.state?.started === true &&
            this.state.bobId == null &&
            this.canWrite
        );
    }

    retryBob(): void {
        if (this.canRetryBob) {
            this.write("Bob could not be set up", this.buildAssistant.start());
        }
    }

    start(): void {
        if (this.canWrite) {
            this.write(
                "The build was not started",
                this.buildAssistant.start(),
            );
        }
    }

    /** Confirms the offered next step, after checking it is still the next. */
    confirm(): void {
        const shown = this.state;
        if (!this.canWrite || !shown?.next) {
            return;
        }
        const expected = shown.last?.id ?? null;
        const step = shown.next.id;
        const request = this.buildAssistant.state().pipe(
            switchMap((fresh) => {
                const unchanged =
                    fresh.next?.id === step &&
                    (fresh.last?.id ?? null) === expected &&
                    !fresh.errors.some((e) => e.component === "progress");
                if (unchanged) {
                    return this.buildAssistant.confirm(expected, step);
                }
                this.writeError =
                    "The step was not confirmed: the build changed in the meantime. Check the step shown now.";
                return of(fresh);
            }),
        );
        this.write("The step was not confirmed", request);
    }

    retryChat(): void {
        this.chatError = null;
        this.ensureChat();
    }

    private write(failed: string, request: Observable<BuildState>): void {
        this.busy = true;
        this.writeError = null;
        this.reads.next(false);
        request.pipe(takeUntilDestroyed(this.destroyRef)).subscribe({
            next: (state) => {
                this.busy = false;
                this.apply(state);
                if (this.missedRefresh) {
                    this.missedRefresh = false;
                    this.refresh();
                }
            },
            error: (error) => {
                this.busy = false;
                const failure = describeRequestError(error);
                if (
                    error instanceof HttpErrorResponse &&
                    error.status === 409
                ) {
                    this.writeError = `${failed}: the build changed in the meantime. Check the step shown now.`;
                } else if (failure.outcomeUnknown) {
                    this.writeError = `It is not known whether this was saved (${failure.reason}). Check the step shown now.`;
                } else {
                    this.writeError = `${failed}: ${failure.reason}.`;
                }
                this.changeDetector.markForCheck();
                this.refresh();
            },
        });
    }

    private apply(state: BuildState): void {
        this.state = state;
        this.readError = null;
        this.changeDetector.markForCheck();
        this.ensureChat();
    }

    private showReadError(error: unknown): void {
        this.readError = `The build could not be read: ${
            describeRequestError(error).reason
        }.`;
        this.changeDetector.markForCheck();
    }

    private routeParam(name: string): string | undefined {
        return this.route.snapshot.firstChild?.params[name];
    }

    /** Shows Bob's existing chat; creates one only if Bob has none. */
    private ensureChat(): void {
        const bobId = this.state?.bobId;
        if (!bobId || !this.bobAvailable) {
            this.chatReady = false;
            this.changeDetector.markForCheck();
            return;
        }
        this.showChatIfOpen(bobId);
        if (this.chatReady || this.chatLookup || this.chatError) {
            return;
        }
        const chatId = this.routeParam("chatUuid");
        const isBobs = (chat: Chat) => chat.personalityId === bobId;
        // Bob may have been provisioned after the list was first read.
        const personality$: Observable<unknown> =
            this.voiceAssistantService.getPersonality(bobId)
                ? of(null)
                : this.voiceAssistantService.reloadPersonalities();
        const lookup = personality$
            .pipe(
                switchMap(() => {
                    if (!this.voiceAssistantService.getPersonality(bobId)) {
                        throw new Error("Bob is not in the assistant list");
                    }
                    return this.chatService.getAllChats();
                }),
                switchMap((chats) => {
                    const own = chats.filter(isBobs);
                    const chosen =
                        own.find((chat) => chat.chatId === chatId) ??
                        own[own.length - 1];
                    return chosen
                        ? of(chosen)
                        : this.chatService.createChat(
                              new ChatDto("Build assistant", bobId),
                          );
                }),
                map((chat) => chat.chatId),
                // The chat service's observables never complete by themselves.
                take(1),
                takeUntilDestroyed(this.destroyRef),
            )
            .subscribe({
                next: (id) => {
                    this.chatLookup = undefined;
                    // Navigating to the address already open emits no event,
                    // so look again afterwards; never start a second lookup.
                    void this.router
                        .navigate(["/build-assistant", bobId, "chat", id], {
                            replaceUrl: true,
                        })
                        .then(() => this.showChatIfOpen(bobId));
                },
                error: (error) => {
                    this.chatLookup = undefined;
                    this.chatError = `Bob's chat could not be opened: ${
                        describeRequestError(error).reason
                    }.`;
                    this.changeDetector.markForCheck();
                },
            });
        // A synchronous answer has already finished the lookup.
        if (!lookup.closed) {
            this.chatLookup = lookup;
        }
    }

    /** True once the child route shows one of Bob's known chats. */
    private showChatIfOpen(bobId: string): void {
        const chatId = this.routeParam("chatUuid");
        this.chatReady =
            this.routeParam("personalityUuid") === bobId &&
            this.voiceAssistantService.getPersonality(bobId) != null &&
            this.chatService.chats.some(
                (chat) =>
                    chat.chatId === chatId && chat.personalityId === bobId,
            );
        this.changeDetector.markForCheck();
    }
}
