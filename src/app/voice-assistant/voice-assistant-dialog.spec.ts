/**
 * Regression tests for the add-personality dialog (tasks-002 task-8,
 * story-017, ADR D13). Pattern: the real component and services against HTTP
 * doubles, so every request the dialog causes is counted.
 */
import {provideHttpClient} from "@angular/common/http";
import {
    HttpTestingController,
    provideHttpClientTesting,
} from "@angular/common/http/testing";
import {
    ComponentFixture,
    TestBed,
    discardPeriodicTasks,
    fakeAsync,
    tick,
} from "@angular/core/testing";
import {provideRouter} from "@angular/router";
import {BehaviorSubject, Subject} from "rxjs";
import {VoiceAssistantComponent} from "./voice-assistant.component";
import {
    CREATE_PERSONALITY_TIMEOUT_MS,
    VoiceAssistantService,
} from "../shared/services/voice-assistant.service";
import {RosService} from "../shared/services/ros-service/ros.service";
import {TokenService} from "../shared/services/token.service";
import {VisibleStateService} from "../shared/services/visible-state.service";
import {visibleConversation} from "../shared/types/visible-state";

const URL = "/api/voice-assistant/personality";
const CHAT_URL = "/api/voice-assistant/chat";

const six = ["Eva", "Thomas", "Ada", "Ben", "Cleo", "Dan"].map(
    (name, index) => ({
        personalityId: `id-${index}`,
        name,
        gender: "Female",
        description: "",
        pauseThreshold: 0.8,
    }),
);
const created = {
    personalityId: "id-new",
    name: "Bruno",
    gender: "Female",
    description: "",
    pauseThreshold: 0.8,
};

describe("Add-personality dialog", () => {
    /** What the robot stores for the unchanged fill() form. */
    const storedBruno = {
        ...created,
        gender: "Male",
        messageHistory: 7,
        reasoningEffort: "none",
    };
    let fixture: ComponentFixture<VoiceAssistantComponent>;
    let component: VoiceAssistantComponent;
    let service: VoiceAssistantService;
    let http: HttpTestingController;

    beforeEach(() => {
        const idle = visibleConversation({
            voiceTurnedOn: false,
            listening: false,
            assistantSpeaking: false,
            holderName: null,
            keyStoreDegraded: false,
            liveUnavailable: false,
        });
        TestBed.configureTestingModule({
            imports: [VoiceAssistantComponent],
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter([]),
                {
                    provide: RosService,
                    useValue: {
                        voiceAssistantStateReceiver$: new Subject(),
                        chatIsListeningReceiver$: new Subject(),
                        voiceTurnTraceReceiver$: new Subject(),
                        chatMessageReceiver$: new Subject(),
                    },
                },
                {
                    provide: TokenService,
                    useValue: {tokenStatus$: new BehaviorSubject({})},
                },
                {
                    provide: VisibleStateService,
                    useValue: {
                        snapshot: idle,
                        snapshot$: new BehaviorSubject(idle),
                    },
                },
            ],
        });
        http = TestBed.inject(HttpTestingController);
        service = TestBed.inject(VoiceAssistantService);
        fixture = TestBed.createComponent(VoiceAssistantComponent);
        component = fixture.componentInstance;
        fixture.detectChanges();
        http.expectOne(URL).flush({voiceAssistantPersonalities: six});
        component.openAddModal();
        render();
    });

    afterEach(() => {
        component.ngbModalRef?.close();
        fixture.destroy();
    });

    const render = () => {
        TestBed.tick();
        fixture.detectChanges();
    };
    const dom = <T extends Element = HTMLElement>(selector: string) =>
        document.body.querySelector(selector) as T | null;
    const text = (selector: string) => dom(selector)?.textContent?.trim() ?? "";
    const saveButton = () => dom<HTMLButtonElement>("#modal-save-button")!;
    const typeName = (name: string) => {
        const input = dom<HTMLInputElement>("#name-input")!;
        input.value = name;
        input.dispatchEvent(new Event("input"));
        render();
    };
    const posts = () => http.match((r) => r.method === "POST" && r.url === URL);
    const listReads = () =>
        http.match((r) => r.method === "GET" && r.url === URL);
    const save = () => {
        component.savePersonality();
        render();
    };

    it("names a missing name at the field and sends nothing", () => {
        typeName("x");
        typeName("");
        save();

        expect(text("[data-test=LBL_Name_Error]")).toBe("Enter a name.");
        expect(saveButton().disabled).toBeTrue();
        expect(posts().length).toBe(0);
        expect(dom("#name-input")).not.toBeNull();
    });

    it("names a taken name at the field and sends nothing", () => {
        typeName("  eVa ");
        save();

        expect(text("[data-test=LBL_Name_Error]")).toBe(
            "A personality with this name already exists.",
        );
        expect(saveButton().disabled).toBeTrue();
        expect(posts().length).toBe(0);
    });

    it("still edits Eva with one PUT and closes at once", () => {
        component.closeModal();
        component.openEditModal("id-0");
        render();
        save();

        const put = http.expectOne(
            (r) => r.method === "PUT" && r.url === `${URL}/id-0`,
        );
        expect(put.request.body.name).toBe("Eva");
        expect(component.saving).toBeFalse();
        expect(posts().length).toBe(0);
    });

    it("stays pending and sends exactly one request for a double click", () => {
        typeName("Bruno");
        save();
        save();
        saveButton().click();

        expect(posts().length).toBe(1);
        expect(saveButton().disabled).toBeTrue();
        expect(saveButton().textContent?.trim()).toBe("Saving…");
        expect(
            dom<HTMLButtonElement>("#modal-cancel-button")!.disabled,
        ).toBeTrue();
        expect(service.personalities.length).toBe(6);
    });

    it("closes and lists exactly one new entry only after the answer", () => {
        const before = service.personalities.slice();
        typeName("Bruno");
        save();
        expect(dom("#name-input")).not.toBeNull();

        posts()[0].flush(created, {status: 201, statusText: "Created"});
        render();

        expect(component.ngbModalRef).toBeDefined();
        expect(service.personalities.map((p) => p.name)).toEqual([
            ...before.map((p) => p.name),
            "Bruno",
        ]);
        expect(service.personalities.slice(0, 6)).toEqual(before);
        const chat = http.expectOne(
            (r) => r.method === "POST" && r.url === CHAT_URL,
        );
        expect(chat.request.body.personalityId).toBe("id-new");
        expect(component.saving).toBeFalse();
    });

    it("shows a failed initial chat and a missing profile apart from the save", () => {
        typeName("Bruno");
        save();
        posts()[0].flush({...created, profileProvisioned: false});
        http.expectOne((r) => r.method === "POST" && r.url === CHAT_URL).flush(
            null,
            {status: 500, statusText: "x"},
        );
        render();

        const notices = text("[data-test=LBL_Create_Notices]");
        expect(notices).toContain("its profile was not set up");
        expect(notices).toContain("its first chat could not be created");
        expect(service.personalities.length).toBe(7);
    });

    const expectKept = (reason: string) => {
        expect(text("[data-test=LBL_Save_Error]")).toContain(
            "Adding the personality failed",
        );
        expect(text("[data-test=LBL_Save_Error]")).toContain(reason);
        expect(dom<HTMLInputElement>("#name-input")!.value).toBe("Bruno");
        expect(component.personalityForm.controls["gender"].value).toBe("Male");
        expect(component.personalityForm.controls["messageHistory"].value).toBe(
            7,
        );
        expect(saveButton().disabled).toBeFalse();
        expect(service.personalities.length).toBe(6);
    };
    const fill = () => {
        typeName("Bruno");
        component.personalityForm.patchValue({
            gender: "Male",
            messageHistory: 7,
        });
        render();
    };

    it("keeps every input and shows the server's reason for a rejected save", () => {
        fill();
        save();
        posts()[0].flush(
            {channel: ["Smart chats are not available on this robot."]},
            {status: 400, statusText: "Bad Request"},
        );
        render();

        expectKept("Smart chats are not available on this robot.");

        // A definite rejection needs no list check before the next attempt.
        save();
        expect(listReads().length).toBe(0);
        expect(posts().length).toBe(1);
    });

    it("keeps every input after a server error", () => {
        fill();
        save();
        posts()[0].flush(null, {status: 500, statusText: "x"});
        render();
        expectKept("server error (500)");
    });

    it("keeps every input after a network error", () => {
        fill();
        save();
        posts()[0].error(new ProgressEvent("error"));
        render();
        expectKept("could not be reached");
    });

    it("keeps every input after a timeout", fakeAsync(() => {
        fill();
        save();
        const [request] = posts();
        tick(CREATE_PERSONALITY_TIMEOUT_MS);
        render();

        expect(request.cancelled).toBeTrue();
        expectKept("no answer");
        discardPeriodicTasks();
    }));

    it("reads the list before resending and does not create a second entry", () => {
        fill();
        save();
        posts()[0].error(new ProgressEvent("error"));
        render();

        save();
        expect(posts().length).toBe(0);
        listReads()[0].flush({
            voiceAssistantPersonalities: [...six, storedBruno],
        });
        render();

        expect(posts().length).toBe(0);
        expect(service.personalities.length).toBe(7);
        expect(component.saving).toBeFalse();
        http.expectOne((r) => r.method === "POST" && r.url === CHAT_URL);
    });

    it("sends again when the list shows the first attempt did not arrive", () => {
        fill();
        save();
        posts()[0].error(new ProgressEvent("error"));
        save();
        listReads()[0].flush({voiceAssistantPersonalities: six});

        expect(posts().length).toBe(1);
    });

    it("does not send again while the list cannot be read", () => {
        fill();
        save();
        posts()[0].error(new ProgressEvent("error"));
        save();
        listReads()[0].error(new ProgressEvent("error"));
        render();

        expect(posts().length).toBe(0);
        expectKept("could not be checked");
    });

    /** First attempt is lost; the second save reads the list. */
    const lostThenCheck = (edit: () => void, list: unknown[]) => {
        fill();
        save();
        posts()[0].error(new ProgressEvent("error"));
        render();
        edit();
        const closeSpy = spyOn(component.ngbModalRef!, "close");
        save();
        listReads()[0].flush({voiceAssistantPersonalities: list});
        render();
        return closeSpy;
    };

    it("closes on the stored entry only when the form is unchanged", () => {
        const closeSpy = lostThenCheck(() => undefined, [...six, storedBruno]);
        expect(closeSpy).toHaveBeenCalledWith("saved");
        expect(posts().length).toBe(0);
    });

    it("keeps an edited model, closes nothing and posts nothing when the earlier attempt was stored", () => {
        const closeSpy = lostThenCheck(
            () => component.personalityForm.patchValue({messageHistory: 9}),
            [...six, created],
        );
        expect(closeSpy).not.toHaveBeenCalled();
        expect(posts().length).toBe(0);
        expect(component.personalityForm.controls["messageHistory"].value).toBe(
            9,
        );
        expect(dom<HTMLInputElement>("#name-input")!.value).toBe("Bruno");
        expect(text("[data-test=LBL_Save_Error]")).toContain(
            "Nothing was sent again",
        );
        expect(component.saving).toBeFalse();
    });

    it("does not post a case-only rename of a stored attempt", () => {
        const closeSpy = lostThenCheck(
            () => typeName("BRUNO"),
            [...six, created],
        );
        expect(closeSpy).not.toHaveBeenCalled();
        expect(posts().length).toBe(0);
        expect(dom<HTMLInputElement>("#name-input")!.value).toBe("BRUNO");
    });

    it("finds the stored attempt regardless of name case on the robot", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [...six, {...storedBruno, name: "bruno"}],
        );
        expect(closeSpy).toHaveBeenCalledWith("saved");
        expect(posts().length).toBe(0);
    });

    const expectUnconfirmed = (closeSpy: jasmine.Spy) => {
        expect(closeSpy).not.toHaveBeenCalled();
        expect(posts().length).toBe(0);
        expect(
            http.match((r) => r.method === "POST" && r.url === CHAT_URL).length,
        ).toBe(0);
        expect(dom<HTMLInputElement>("#name-input")!.value).toBe("Bruno");
        expect(component.personalityForm.controls["messageHistory"].value).toBe(
            7,
        );
        expect(text("[data-test=LBL_Save_Error]")).toContain(
            "cannot be confirmed",
        );
        expect(component.saving).toBeFalse();
    };

    it("keeps an unchanged form when the stored Bruno conflicts in a field", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [...six, {...storedBruno, messageHistory: 15}],
        );
        expectUnconfirmed(closeSpy);
    });

    it("sends nothing on another Save after a conflict and shows the taken name", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [...six, {...storedBruno, messageHistory: 15}],
        );
        expectUnconfirmed(closeSpy);

        save();

        expect(posts().length).toBe(0);
        expect(listReads().length).toBe(0);
        expect(
            http.match((r) => r.method === "POST" && r.url === CHAT_URL).length,
        ).toBe(0);
        expect(closeSpy).not.toHaveBeenCalled();
        expect(text("[data-test=LBL_Name_Error]")).toContain("already exists");
        expect(dom<HTMLInputElement>("#name-input")!.value).toBe("Bruno");
        expect(component.personalityForm.controls["messageHistory"].value).toBe(
            7,
        );
    });

    it("still saves an unused name after a conflict", () => {
        lostThenCheck(
            () => undefined,
            [...six, {...storedBruno, messageHistory: 15}],
        );
        typeName("Bruno II");
        save();
        expect(posts().length).toBe(1);
    });

    it("keeps an unchanged form when the stored model differs only in modelRef", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [
                ...six,
                {...storedBruno, providerRef: "default", modelRef: "model:5"},
            ],
        );
        expectUnconfirmed(closeSpy);
    });

    it("confirms the stored entry when its modelRef matches the form", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [
                ...six,
                {...storedBruno, providerRef: "default", modelRef: "default"},
            ],
        );
        expect(closeSpy).toHaveBeenCalledWith("saved");
        expect(posts().length).toBe(0);
    });

    it("keeps an unchanged form when the stored Bruno conflicts in a field", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [...six, storedBruno, {...storedBruno, personalityId: "id-new-2"}],
        );
        expectUnconfirmed(closeSpy);
    });

    it("keeps an unchanged form when the matching record has no ID", () => {
        const closeSpy = lostThenCheck(
            () => undefined,
            [...six, {...storedBruno, personalityId: ""}],
        );
        expectUnconfirmed(closeSpy);
    });

    it("sends the changed form when the list shows nothing new", () => {
        lostThenCheck(
            () => component.personalityForm.patchValue({messageHistory: 9}),
            six,
        );
        expect(posts().length).toBe(1);
    });

    it("rejects a list without personalities and sends nothing", () => {
        fill();
        save();
        posts()[0].error(new ProgressEvent("error"));
        save();
        listReads()[0].flush({});
        render();

        expect(posts().length).toBe(0);
        expect(service.personalities.length).toBe(6);
        expectKept("could not be checked");
    });
});
