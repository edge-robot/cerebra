import {Injectable} from "@angular/core";
import {ApiService} from "./api.service";
import {
    VoiceAssistant,
    parseDtoToVoiceAssistant,
    personalityDialogFromRecord,
    personalityWriteBody,
} from "../types/voice-assistant";
import {ChannelCapabilityService} from "./channel-capability.service";
import {
    BehaviorSubject,
    Observable,
    Subject,
    catchError,
    map,
    throwError,
    timeout,
} from "rxjs";
import {UrlConstants} from "./url.constants";
import {SidebarService} from "../interfaces/sidebar-service.interface";
import {SidebarElement} from "../interfaces/sidebar-element.interface";
import {RosService} from "./ros-service/ros.service";
import {VoiceAssistantState} from "src/app/shared/types/voice-assistant-state";
import {
    VoiceTurnTraceEvent,
    parseTurnTrace,
} from "src/app/shared/types/voice-status";
import {AssistantModel} from "../types/assistantModel";
import {Program} from "../types/program";
import {
    PersonalityWarmth,
    parsePersonalityWarmth,
} from "../types/personality-warmth";
import {
    CatalogueProviderRecord,
    flattenProviderCatalogue,
    providerIdOf,
    providerRefFromSelection,
    selectionFromModelRef,
} from "../types/provider-registry";

/** After this the dialog reports that it got no answer. */
export const CREATE_PERSONALITY_TIMEOUT_MS = 30_000;

@Injectable({
    providedIn: "root",
})
export class VoiceAssistantService implements SidebarService {
    voiceAssistantStateObservable: Observable<VoiceAssistantState>;
    /** True while the robot reads the microphone for `chatId`. */
    chatIsListeningObservable: Observable<{chatId: string; listening: boolean}>;
    /** Parsed `/voice_turn_trace` events, newest last; null for malformed lines. */
    turnTraceObservable: Observable<VoiceTurnTraceEvent | null>;
    personalities: VoiceAssistant[] = [];
    personalitiesSubject: BehaviorSubject<VoiceAssistant[]> =
        new BehaviorSubject<VoiceAssistant[]>([]);
    uuidSubject: Subject<string> = new Subject<string>();
    voiceAssistantActiveStatus: boolean = false;
    assistantModelsSubject: BehaviorSubject<AssistantModel[]> =
        new BehaviorSubject<AssistantModel[]>([]);
    programsSubject: BehaviorSubject<Program[]> = new BehaviorSubject<
        Program[]
    >([]);
    voiceAssistantActiveStatusSubject: Subject<boolean> =
        new Subject<boolean>();

    /** Server-side voice-container health (node liveness + resolvable key). */
    voiceAssistantHealth(): Observable<unknown> {
        return this.apiService.get(UrlConstants.VOICE_ASSISTANT_HEALTH);
    }

    /**
     * Whether the Hermes daemon already holds this personality's warm agent
     * (PR-2130). Reads the daemon's agent cache; it never warms anything.
     */
    personalityWarmth(personalityId: string): Observable<PersonalityWarmth> {
        return this.apiService
            .get(this.warmthUrl(personalityId))
            .pipe(map((raw: unknown) => parsePersonalityWarmth(raw)));
    }

    /**
     * Warm one personality (PR-2130). The daemon builds the cached agent and
     * runs no model request, so this costs no tokens. Answers the state after
     * the attempt.
     */
    warmPersonality(personalityId: string): Observable<PersonalityWarmth> {
        return this.apiService
            .post(this.warmthUrl(personalityId), {})
            .pipe(map((raw: unknown) => parsePersonalityWarmth(raw)));
    }

    private warmthUrl(personalityId: string): string {
        return `${UrlConstants.PERSONALITY}/${personalityId}/warm`;
    }

    constructor(
        private apiService: ApiService,
        private rosService: RosService,
        private channelCapability: ChannelCapabilityService,
    ) {
        this.getAllPersonalities();
        this.getAllAssistantModels();
        this.getAllPrograms();

        this.voiceAssistantStateObservable =
            this.rosService.voiceAssistantStateReceiver$.pipe(
                map((state) => ({
                    turnedOn: state.turned_on,
                    chatId: state.chat_id,
                })),
            );

        this.chatIsListeningObservable =
            this.rosService.chatIsListeningReceiver$.pipe(
                map((message) => ({
                    chatId: message.chat_id,
                    listening: message.listening === true,
                })),
            );

        this.turnTraceObservable = this.rosService.voiceTurnTraceReceiver$.pipe(
            map((raw) => parseTurnTrace(raw)),
        );
    }

    setVoiceAssistantState(nextState: VoiceAssistantState) {
        return this.rosService.setVoiceAssistantState({
            turned_on: nextState.turnedOn,
            chat_id: nextState.chatId,
        });
    }

    private updatePersonality(updatePersonality: VoiceAssistant) {
        const index = this.personalities.findIndex(
            (p) => p.personalityId === updatePersonality.personalityId,
        );
        this.personalities[index] = updatePersonality;
        this.personalitiesSubject.next(this.personalities.slice());
    }

    private setPersonalities(personalities: VoiceAssistant[]) {
        const newPersonalities: VoiceAssistant[] = [];

        personalities.forEach((m) => {
            // The canonical modelRef wins over the legacy aliases, as in
            // parseDtoToVoiceAssistant; otherwise rows that differ only in
            // modelRef would look identical.
            const canonical = selectionFromModelRef(
                (m as {modelRef?: string | null}).modelRef,
            );
            const choice =
                canonical == null ? null : providerRefFromSelection(canonical);
            const personality = new VoiceAssistant(
                m.personalityId,
                m.name,
                m.gender,
                m.pauseThreshold,
                m.description,
                choice ? choice.assistantModelId : m.assistantModelId,
                m.messageHistory,
                choice ? choice.providerRef : m.providerRef,
                m.channel,
                personalityDialogFromRecord(m),
            );
            personality.needsNewModel = m.needsNewModel === true;
            newPersonalities.push(personality);
        });
        this.personalities = newPersonalities;
        this.personalitiesSubject.next(this.personalities.slice());
    }

    private addPersonality(personality: VoiceAssistant) {
        // A list read may already have delivered this row; never list it twice.
        const index = this.personalities.findIndex(
            (p) => p.personalityId === personality.personalityId,
        );
        if (index >= 0) {
            this.personalities[index] = personality;
        } else {
            this.personalities.push(personality);
        }
        this.personalitiesSubject.next(this.personalities.slice());
    }

    private deletePersonality(id: string) {
        this.personalities.splice(
            this.personalities.findIndex((p) => p.personalityId === id),
            1,
        );
        this.personalitiesSubject.next(this.personalities.slice());
    }

    getPersonality(uuid: string) {
        return this.personalities.find((voiceAssistant) => {
            return voiceAssistant.personalityId === uuid;
        });
    }

    getAllPersonalities() {
        this.fetchPersonalities()
            .pipe(
                catchError((err) => {
                    console.log(err);
                    return throwError(() => err);
                }),
            )
            .subscribe();
    }

    /** The list and the channel document carry the same installation fact. */
    private noteInstallerFlag(body: unknown): void {
        if (body == null || typeof body !== "object") {
            return;
        }
        const flag = (body as {smartChatsEnabled?: unknown}).smartChatsEnabled;
        if (typeof flag === "boolean") {
            this.channelCapability.applyInstallerFlag(flag);
        }
    }

    setProviderCredential(providerId: number, credentialRef: string | null) {
        const next = this.assistantModelsSubject.getValue().map((model) => {
            if (providerIdOf(model) !== providerId) {
                return model;
            }
            return new AssistantModel(
                model.id,
                model.apiName,
                model.visualName,
                model.hasImageSupport,
                model.endpointBase,
                model.capabilities,
                credentialRef,
                model.isDefault,
                model.retired,
                model.providerId,
                model.providerName,
            );
        });
        this.assistantModelsSubject.next(next);
    }

    getAllAssistantModels() {
        this.apiService
            .get(UrlConstants.PROVIDER)
            .pipe(
                catchError((err) => {
                    console.log(err);
                    return throwError(() => err);
                }),
            )
            .subscribe((response) => {
                const providers = response["providers"] as
                    | CatalogueProviderRecord[]
                    | undefined;
                if (providers == null) {
                    return;
                }
                this.assistantModelsSubject.next(
                    flattenProviderCatalogue(providers).map((dto) =>
                        AssistantModel.parseDtoToAssistantModel(dto),
                    ),
                );
            });
    }

    getAllPrograms() {
        this.apiService.get(UrlConstants.PROGRAM).subscribe({
            next: (response) => {
                const raw = (response as {programs?: unknown[]})?.programs;
                const programs = Array.isArray(raw)
                    ? raw.map((dto) => Program.fromDTO(dto as Program))
                    : [];
                this.programsSubject.next(programs);
            },
            error: () => {
                this.programsSubject.next([]);
            },
        });
    }

    /**
     * Input: the personality to add. Output: cold observable of the stored
     * personality; the list changes only on a confirmed answer. The caller
     * subscribes, shows errors and opens the initial chat (ADR D13).
     */
    createPersonality(dto: VoiceAssistant): Observable<VoiceAssistant> {
        return this.apiService
            .post(
                UrlConstants.PERSONALITY,
                personalityWriteBody(
                    dto,
                    this.channelCapability.smartChatsEnabled,
                ),
            )
            .pipe(
                timeout({first: CREATE_PERSONALITY_TIMEOUT_MS}),
                map((response) => {
                    if (!response?.personalityId) {
                        throw new Error(
                            "create answered without a personality",
                        );
                    }
                    this.noteInstallerFlag(response);
                    const created = parseDtoToVoiceAssistant(response);
                    created.profileProvisioned = response.profileProvisioned;
                    this.addPersonality(created);
                    return created;
                }),
            );
    }

    /** Reads the list again. Output: the personalities the robot holds now. */
    reloadPersonalities(): Observable<VoiceAssistant[]> {
        return this.fetchPersonalities().pipe(
            timeout({first: CREATE_PERSONALITY_TIMEOUT_MS}),
        );
    }

    private fetchPersonalities(): Observable<VoiceAssistant[]> {
        return this.apiService.get(UrlConstants.PERSONALITY).pipe(
            map((response) => {
                const rows = response?.["voiceAssistantPersonalities"];
                // A missing list is not an empty one: reconciliation and the
                // duplicate check would act on a false picture (ADR D13).
                if (!Array.isArray(rows)) {
                    throw new Error("personality list is malformed");
                }
                this.noteInstallerFlag(rows[0]);
                this.setPersonalities(rows as VoiceAssistant[]);
                return this.personalities;
            }),
        );
    }

    updatePersonalityById(personality: VoiceAssistant) {
        this.apiService
            .put(
                UrlConstants.PERSONALITY + `/${personality.personalityId}`,
                personalityWriteBody(
                    personality,
                    this.channelCapability.smartChatsEnabled,
                ),
            )
            .pipe(
                catchError((err) => {
                    console.log(err);
                    return throwError(() => err);
                }),
            )
            .subscribe((response) => {
                this.noteInstallerFlag(response);
                this.updatePersonality(
                    parseDtoToVoiceAssistant(response as VoiceAssistant),
                );
            });
    }

    deletePersonalityById(id: string) {
        this.apiService
            .delete(UrlConstants.PERSONALITY + `/${id}`)
            .pipe(
                catchError((err) => {
                    console.log(err);
                    return throwError(() => err);
                }),
            )
            .subscribe(() => {
                this.deletePersonality(id);
            });
    }

    getSubject(): Observable<SidebarElement[]> {
        return this.personalitiesSubject;
    }

    getModels(): Observable<AssistantModel[]> {
        return this.assistantModelsSubject;
    }
}
