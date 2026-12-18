/**
 * Bob-only composer gate of the deep-chat window (ADR D26, task-18).
 * Pattern: the build flag is an injection token, so one spec states both
 * builds - `bob-demo` (gate true) and an ordinary build (gate false) - without
 * rebuilding the application. The key store is degraded in every case here,
 * which is the installed state on the robot (research-004).
 */
import {ElementRef} from "@angular/core";
import {ComponentFixture, TestBed} from "@angular/core/testing";
import {HttpClientTestingModule} from "@angular/common/http/testing";
import {ActivatedRoute} from "@angular/router";
import {RouterTestingModule} from "@angular/router/testing";
import {BehaviorSubject, of, Subject, throwError} from "rxjs";
import {ChatService} from "src/app/shared/services/chat.service";
import {TokenService} from "src/app/shared/services/token.service";
import {VoiceAssistantService} from "src/app/shared/services/voice-assistant.service";
import {RosService} from "src/app/shared/services/ros-service/ros.service";
import {KeyStoreService} from "src/app/system/keys/key-store.service";
import {KeyStoreSessionService} from "src/app/system/keys/key-store-session.service";
import {
    DEGRADED_MODE,
    UNLOCKED_MODE,
    degradedChatReply,
} from "src/app/system/keys/key-store-session";
import {
    BOB_UNAVAILABLE_TEXT,
    DEEP_CHAT_READY_PLACEHOLDER,
} from "src/app/shared/types/provider-registry";
import {
    BOB_COMPOSER_GATE as DEFAULT_BUILD_GATE,
    BOB_COMPOSER_GATE_ENABLED,
} from "src/app/shared/types/bob-composer-gate";
import {BOB_COMPOSER_GATE as BOB_DEMO_BUILD_GATE} from "src/app/shared/types/bob-composer-gate.bob-demo";
import {
    BuildAssistantService,
    BuildState,
} from "src/app/build-assistant/build-assistant.service";
import {Chat} from "src/app/shared/types/chat.class";
import {AssistantModel} from "src/app/shared/types/assistantModel";
import {VoiceAssistantState} from "src/app/shared/types/voice-assistant-state";
import {VoiceTurnTraceEvent} from "src/app/shared/types/voice-status";
import {createServiceSpy} from "src/app/shared/testing/create-service-spy";
import {ChatWindowDeepChatComponent} from "./chat-window-deep-chat.component";

const BOB_ID = "bob-personality-id";
const EVA_ID = "eva-personality-id";
const CHAT_ID = "bob-chat-id";

function buildState(overrides: Partial<BuildState> = {}): BuildState {
    return {
        project: "EDU/head",
        started: true,
        last: null,
        next: null,
        sourceCommit: "cb0190d6",
        bobId: BOB_ID,
        errors: [],
        ...overrides,
    };
}

describe("ChatWindowDeepChatComponent: Bob composer gate (D26)", () => {
    let component: ChatWindowDeepChatComponent;
    let fixture: ComponentFixture<ChatWindowDeepChatComponent>;
    let chatService: jasmine.SpyObj<ChatService>;
    let buildAssistant: jasmine.SpyObj<BuildAssistantService>;
    let paramsSubject: Subject<{chatUuid: string}>;
    let deepChat: {
        addMessage: jasmine.Spy;
        disableSubmitButton: jasmine.Spy;
        connect?: {handler: (body: any, signals: any) => void};
        textInput?: {
            disabled?: boolean;
            placeholder?: {text: string};
            characterLimit?: number;
        };
        [key: string]: unknown;
    };
    let responses: unknown[];

    /**
     * Input: whether this is the `bob-demo` build and which chat is open.
     * Output: a started component whose composer has been resolved once.
     */
    async function start(options: {
        gate: boolean;
        personalityId?: string;
        unlocked?: boolean;
    }): Promise<void> {
        const personalityId = options.personalityId ?? BOB_ID;
        paramsSubject = new Subject<{chatUuid: string}>();
        responses = [];

        const chatServiceSpy = jasmine.createSpyObj<ChatService>(
            "ChatService",
            [
                "filterMessageUpdates",
                "getChatMessagesObservable",
                "getChatMessagesForHistory",
                "refreshChatMessages",
                "sendChatMessage",
                "getMessagesByChatId",
                "getChat",
                "createChat",
            ],
        );
        const tokenServiceSpy = createServiceSpy<TokenService>(
            "TokenService",
            ["checkTokenExists"],
            {
                // No SmartConnect token: the composer's session gate is closed.
                tokenStatus$: of({
                    tokenExists: false,
                    tokenActive: false,
                    service: "unavailable",
                }),
            },
        );
        const keyStoreSpy = jasmine.createSpyObj<KeyStoreService>(
            "KeyStoreService",
            ["status"],
        );
        // Encryption on, no stored provider credential: the degraded store.
        keyStoreSpy.status.and.returnValue(
            of({encryptKeyStorage: true, credentialRefs: [], mode: "degraded"}),
        );
        const voiceAssistantSpy = createServiceSpy<VoiceAssistantService>(
            "VoiceAssistantService",
            ["getPersonality", "voiceAssistantHealth"],
            {
                voiceAssistantStateObservable:
                    new BehaviorSubject<VoiceAssistantState>({
                        turnedOn: false,
                        chatId: "",
                    }).asObservable(),
                turnTraceObservable:
                    new Subject<VoiceTurnTraceEvent | null>().asObservable(),
                assistantModelsSubject: new BehaviorSubject<AssistantModel[]>(
                    [],
                ),
            },
        );
        voiceAssistantSpy.voiceAssistantHealth.and.returnValue(of(null));
        voiceAssistantSpy.getPersonality.and.returnValue({
            personalityId,
            name: personalityId === BOB_ID ? "Build assistant" : "Eva",
        } as any);
        const buildAssistantSpy = jasmine.createSpyObj<BuildAssistantService>(
            "BuildAssistantService",
            ["state"],
        );
        buildAssistantSpy.state.and.returnValue(of(buildState()));

        TestBed.resetTestingModule();
        await TestBed.configureTestingModule({
            imports: [
                HttpClientTestingModule,
                RouterTestingModule,
                ChatWindowDeepChatComponent,
            ],
            providers: [
                {
                    provide: ActivatedRoute,
                    useValue: {
                        snapshot: {params: {personalityUuid: personalityId}},
                        params: paramsSubject,
                    },
                },
                {provide: ChatService, useValue: chatServiceSpy},
                {provide: TokenService, useValue: tokenServiceSpy},
                {provide: KeyStoreService, useValue: keyStoreSpy},
                {provide: VoiceAssistantService, useValue: voiceAssistantSpy},
                {provide: BuildAssistantService, useValue: buildAssistantSpy},
                {
                    provide: RosService,
                    useValue: {connectionStatus$: of(true)},
                },
                {provide: BOB_COMPOSER_GATE_ENABLED, useValue: options.gate},
            ],
        }).compileComponents();

        chatService = TestBed.inject(
            ChatService,
        ) as jasmine.SpyObj<ChatService>;
        buildAssistant = TestBed.inject(
            BuildAssistantService,
        ) as jasmine.SpyObj<BuildAssistantService>;
        const messages = new BehaviorSubject<never[]>([]);
        chatService.getChatMessagesObservable.and.returnValue(messages as any);
        chatService.getChatMessagesForHistory.and.returnValue(of([]) as any);
        chatService.filterMessageUpdates.and.callFake((m: any) => m);
        chatService.getMessagesByChatId.and.returnValue(of([]));
        chatService.sendChatMessage.and.returnValue(of(undefined));
        chatService.getChat.and.returnValue(
            new Chat("Build assistant", personalityId, CHAT_ID),
        );

        const session = TestBed.inject(KeyStoreSessionService);
        session.mode =
            options.unlocked === true ? UNLOCKED_MODE : DEGRADED_MODE;

        deepChat = {
            addMessage: jasmine.createSpy("addMessage"),
            disableSubmitButton: jasmine.createSpy("disableSubmitButton"),
        };
        fixture = TestBed.createComponent(ChatWindowDeepChatComponent);
        component = fixture.componentInstance;
        component.deepChatRef = {nativeElement: deepChat} as ElementRef;
        component.ngOnInit();
        paramsSubject.next({chatUuid: CHAT_ID});
        component.ngAfterViewInit();
    }

    /** Sends one line the way deep-chat does and collects every answer. */
    function submit(text = "Was drucke ich als Nächstes?"): void {
        deepChat.connect!.handler(
            {messages: [{role: "user", text}]},
            {
                onResponse: (response: unknown) => responses.push(response),
                onClose: () => undefined,
            },
        );
    }

    /** Publishes another server state, as a navigation or a refresh does. */
    function publishState(state: BuildState): void {
        buildAssistant.state.and.returnValue(of(state));
        paramsSubject.next({chatUuid: CHAT_ID});
    }

    it("accepts a Bob turn in bob-demo while the key store is degraded", async () => {
        await start({gate: true});

        expect(deepChat.textInput?.disabled).toBeFalse();
        expect(deepChat.textInput?.placeholder?.text).toBe(
            DEEP_CHAT_READY_PLACEHOLDER,
        );

        submit();
        expect(chatService.sendChatMessage).toHaveBeenCalledTimes(1);
        expect(chatService.sendChatMessage.calls.mostRecent().args[0]).toBe(
            CHAT_ID,
        );
        expect(responses).toEqual([]);
    });

    it("disables the composer and refuses the turn when Bob is not ready", async () => {
        await start({gate: true});
        publishState(buildState({bobId: null}));

        expect(deepChat.textInput?.disabled).toBeTrue();
        expect(deepChat.textInput?.placeholder?.text).toBe(
            BOB_UNAVAILABLE_TEXT,
        );

        submit();
        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
        expect(responses).toEqual([{text: BOB_UNAVAILABLE_TEXT}]);
    });

    it("treats a reported Bob error as not ready", async () => {
        await start({gate: true});
        publishState(
            buildState({
                errors: [{component: "bob", message: "Bob is not set up."}],
            }),
        );

        expect(deepChat.textInput?.disabled).toBeTrue();
        submit();
        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
    });

    it("dispatches nothing when readiness is lost before the send", async () => {
        await start({gate: true});
        expect(deepChat.textInput?.disabled).toBeFalse();

        // The composer was enabled; the robot then loses Bob.
        publishState(buildState({bobId: null}));
        submit();

        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
        expect(chatService.createChat).not.toHaveBeenCalled();
        expect(responses).toEqual([{text: BOB_UNAVAILABLE_TEXT}]);
    });

    it("does not treat a failed state read as readiness", async () => {
        await start({gate: true});
        buildAssistant.state.and.returnValue(
            throwError(() => new Error("state unreachable")),
        );
        paramsSubject.next({chatUuid: CHAT_ID});

        expect(deepChat.textInput?.disabled).toBeTrue();
        submit();
        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
    });

    it("keeps the degraded refusal for Eva in the same bob-demo build", async () => {
        await start({gate: true, personalityId: EVA_ID});

        expect(deepChat.textInput?.disabled).toBeTrue();
        submit();
        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
        expect(responses).toEqual([
            {role: "ai", text: degradedChatReply("Eva")},
        ]);
    });

    it("keeps the degraded refusal for Bob's own chat in an ordinary build", async () => {
        await start({gate: false});

        expect(deepChat.textInput?.disabled).toBeTrue();
        expect(deepChat.textInput?.placeholder?.text).not.toBe(
            BOB_UNAVAILABLE_TEXT,
        );
        submit();
        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
        expect(responses).toEqual([
            {role: "ai", text: degradedChatReply("Build assistant")},
        ]);
    });

    it("never reads Bob state in an ordinary build", async () => {
        await start({gate: false});
        expect(buildAssistant.state).not.toHaveBeenCalled();
    });

    it("compiles the gate off by default and on only in the bob-demo file", () => {
        // The build switch itself: angular.json swaps the second file for the
        // first in bob-demo (scripts/check-bob-demo-replacements.mjs checks
        // that wiring, which a minified bundle no longer shows).
        expect(DEFAULT_BUILD_GATE).toBeFalse();
        expect(BOB_DEMO_BUILD_GATE).toBeTrue();
    });

    it("stops applying the Bob gate after navigating to another personality", async () => {
        await start({gate: true});
        expect(deepChat.textInput?.disabled).toBeFalse();

        // Same window, another chat: the stale Bob readiness must not carry
        // the composer of a personality that is not Bob.
        chatService.getChat.and.returnValue(
            new Chat("Eva", EVA_ID, "eva-chat-id"),
        );
        paramsSubject.next({chatUuid: "eva-chat-id"});

        expect(deepChat.textInput?.disabled).toBeTrue();
        submit();
        expect(chatService.sendChatMessage).not.toHaveBeenCalled();
    });
});
