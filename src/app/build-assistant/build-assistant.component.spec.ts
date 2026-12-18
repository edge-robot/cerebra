/**
 * Tests of the Build Assistant view (tasks-002 task-8, story-022): the real
 * route table, component and services against HTTP doubles of the task-7
 * contract.
 */
import {provideHttpClient} from "@angular/common/http";
import {
    HttpTestingController,
    TestRequest,
    provideHttpClientTesting,
} from "@angular/common/http/testing";
import {Component} from "@angular/core";
import {
    TestBed,
    discardPeriodicTasks,
    fakeAsync,
    tick,
} from "@angular/core/testing";
import {Route, Router, provideRouter, withRouterConfig} from "@angular/router";
import {RouterTestingHarness} from "@angular/router/testing";
import {Subject} from "rxjs";
import {routes} from "../app-routing.module";
import {RosService} from "../shared/services/ros-service/ros.service";
import {BOB_UNAVAILABLE_TEXT} from "../shared/types/provider-registry";
import {
    BuildAssistantComponent,
    CHAT_REFRESH_DELAY_MS,
} from "./build-assistant.component";

const BOB = "0b0b0b0b-1111-4222-8333-444444444444";
const CHAT = "c4a7c4a7-1111-4222-8333-444444444444";
const PERSONALITY_URL = "/api/voice-assistant/personality";
const CHAT_URL = "/api/voice-assistant/chat";
const STATE_URL = "/api/build-assistant/state";
const START_URL = "/api/build-assistant/start";
const CONFIRM_URL = "/api/build-assistant/confirm";

const card = (n: number, imageId: string | null = `img-${n}`) => ({
    id: `step-${n}`,
    book: "print-book",
    section: `Section ${n}`,
    page: 10 + n,
    excerpt: `Do thing ${n}.`,
    imageId,
});
const state = (overrides: object = {}) => ({
    project: "EDU/head",
    started: true,
    last: {...card(1), date: "2026-12-17"},
    next: card(2),
    sourceCommit: "cb0190d",
    bobId: BOB,
    errors: [],
    ...overrides,
});
const bob = {
    personalityId: BOB,
    name: "Bob",
    gender: "Male",
    description: "",
    pauseThreshold: 0.8,
};
const bobChat = {chatId: CHAT, topic: "Initial", personalityId: BOB};

@Component({template: "bob chat"})
class ChatStubComponent {}

describe("Build Assistant", () => {
    let http: HttpTestingController;
    let harness: RouterTestingHarness;
    let messages: Subject<{chat_id: string; is_user: boolean}>;

    beforeEach(() => {
        messages = new Subject();
        const route = routes.find((r) => r.path === "build-assistant")!;
        const child = route.children![0];
        const testRoute: Route = {
            ...route,
            children: [
                {
                    ...child,
                    loadComponent: undefined,
                    component: ChatStubComponent,
                },
            ],
        };
        TestBed.configureTestingModule({
            providers: [
                provideHttpClient(),
                provideHttpClientTesting(),
                provideRouter(
                    [testRoute],
                    withRouterConfig({paramsInheritanceStrategy: "always"}),
                ),
                {
                    provide: RosService,
                    useValue: {
                        voiceAssistantStateReceiver$: new Subject(),
                        chatIsListeningReceiver$: new Subject(),
                        voiceTurnTraceReceiver$: new Subject(),
                        chatMessageReceiver$: messages,
                    },
                },
            ],
        });
        http = TestBed.inject(HttpTestingController);
    });

    const dom = (test: string) =>
        harness.routeNativeElement!.querySelector<HTMLElement>(
            `[data-test=${test}]`,
        );
    const text = (test: string) => dom(test)?.textContent?.trim() ?? "";
    const whole = () => harness.routeNativeElement!.textContent ?? "";
    const render = () => {
        tick();
        harness.detectChanges();
    };
    const one = (method: string, url: string): TestRequest => {
        const request = http.expectOne(
            (r) => r.method === method && r.url === url,
        );
        return request;
    };
    const count = (method: string, url: string) =>
        http.match((r) => r.method === method && r.url === url).length;
    const click = (test: string) => {
        dom(test)!.click();
        render();
    };

    /** Opens the menu entry and answers the background reads. */
    const open = (url = "/build-assistant") => {
        void RouterTestingHarness.create().then((h) => (harness = h));
        tick();
        void harness.navigateByUrl(url, BuildAssistantComponent);
        tick();
    };
    const answerLists = (personalities: object[] = [bob]) => {
        http.match((r) => r.method === "GET" && r.url === PERSONALITY_URL)
            .filter((r) => !r.cancelled)
            .forEach((r) =>
                r.flush({voiceAssistantPersonalities: personalities}),
            );
        http.match("/api/assistant/provider");
    };
    const answerChats = (chats: object[] = [bobChat]) => {
        http.match((r) => r.method === "GET" && r.url === CHAT_URL)
            .filter((r) => !r.cancelled)
            .forEach((r) => r.flush({voiceAssistantChats: chats}));
        render();
    };
    const show = (body: object = state()) => {
        open();
        one("GET", STATE_URL).flush(body);
        answerLists();
        answerChats();
        render();
        discardPeriodicTasks();
    };

    it("adds the child route with both resolvers before the wildcard", () => {
        const paths = routes.map((r) => r.path);
        expect(paths.indexOf("build-assistant")).toBeGreaterThan(-1);
        expect(paths.indexOf("build-assistant")).toBeLessThan(
            paths.indexOf("**"),
        );
        const child = routes.find((r) => r.path === "build-assistant")!
            .children![0];
        expect(child.path).toBe(":personalityUuid/chat/:chatUuid");
        expect(Object.keys(child.resolve!)).toEqual(["personality", "chat"]);
    });

    it("opens Bob's existing chat beside the last and next card", fakeAsync(() => {
        show();

        expect(TestBed.inject(Router).url).toBe(
            `/build-assistant/${BOB}/chat/${CHAT}`,
        );
        expect(whole()).toContain("bob chat");
        expect(text("SEC_Build_Last")).toContain("Confirmed on 2026-12-17");
        expect(text("SEC_Build_Last")).toContain("page 11");
        expect(text("SEC_Build_Next")).toContain("Do thing 2.");
        expect(text("SEC_Build_Next")).toContain("page 12");
        expect(
            dom("SEC_Build_Next")!.querySelector("img")!.getAttribute("src"),
        ).toBe("/api/build-assistant/images/img-2?v=cb0190d");
        expect(count("POST", CHAT_URL)).toBe(0);
    }));

    it("creates a chat only when Bob has none", fakeAsync(() => {
        open();
        one("GET", STATE_URL).flush(state());
        answerLists();
        answerChats([]);
        const create = one("POST", CHAT_URL);
        expect(create.request.body.personalityId).toBe(BOB);
        create.flush(bobChat);
        render();

        expect(whole()).toContain("bob chat");
        discardPeriodicTasks();
    }));

    it("starts the EDU head build with one click", fakeAsync(() => {
        show(state({started: false, last: null, next: card(1)}));
        expect(dom("BTN_Build_Confirm")).toBeNull();

        click("BTN_Build_Start");
        one("POST", START_URL).flush(state({last: null, next: card(1)}));
        render();

        expect(dom("BTN_Build_Start")).toBeNull();
        expect(dom("BTN_Build_Confirm")).not.toBeNull();
        discardPeriodicTasks();
    }));

    it("reads again, then confirms the shown step once", fakeAsync(() => {
        show();

        click("BTN_Build_Confirm");
        dom("BTN_Build_Confirm")!.click();
        one("GET", STATE_URL).flush(state());
        const confirm = one("POST", CONFIRM_URL);
        expect(confirm.request.body).toEqual({
            expectedStep: "step-1",
            step: "step-2",
        });
        confirm.flush(state({last: card(2), next: card(3)}));
        render();

        expect(text("SEC_Build_Next")).toContain("Do thing 3.");
        expect(count("POST", CONFIRM_URL)).toBe(0);
        discardPeriodicTasks();
    }));

    it("does not confirm when the chat has moved on", fakeAsync(() => {
        show();

        click("BTN_Build_Confirm");
        one("GET", STATE_URL).flush(state({last: card(2), next: card(3)}));
        render();

        expect(count("POST", CONFIRM_URL)).toBe(0);
        expect(text("LBL_Build_Write_Error")).toContain("not confirmed");
        expect(text("SEC_Build_Next")).toContain("Do thing 3.");
        discardPeriodicTasks();
    }));

    it("reads again after a conflict and claims no success", fakeAsync(() => {
        show();

        click("BTN_Build_Confirm");
        one("GET", STATE_URL).flush(state());
        one("POST", CONFIRM_URL).flush(null, {
            status: 409,
            statusText: "Conflict",
        });
        render();
        one("GET", STATE_URL).flush(state({last: card(2), next: card(3)}));
        render();

        expect(text("LBL_Build_Write_Error")).toContain(
            "changed in the meantime",
        );
        expect(text("SEC_Build_Next")).toContain("Do thing 3.");
        discardPeriodicTasks();
    }));

    it("names a failed write and keeps the unconfirmed step", fakeAsync(() => {
        show();

        click("BTN_Build_Confirm");
        one("GET", STATE_URL).flush(state());
        one("POST", CONFIRM_URL).flush(null, {status: 500, statusText: "x"});
        render();
        one("GET", STATE_URL).flush(state());
        render();

        expect(text("LBL_Build_Write_Error")).toContain("not known");
        expect(text("SEC_Build_Next")).toContain("Do thing 2.");
        discardPeriodicTasks();
    }));

    it("reads the record again after Bob has answered in the chat", fakeAsync(() => {
        show();

        messages.next({chat_id: CHAT, is_user: true});
        messages.next({chat_id: "other", is_user: false});
        tick(CHAT_REFRESH_DELAY_MS);
        expect(count("GET", STATE_URL)).toBe(0);
        messages.next({chat_id: CHAT, is_user: false});
        messages.next({chat_id: CHAT, is_user: false});
        tick(CHAT_REFRESH_DELAY_MS);
        one("GET", STATE_URL).flush(state({last: card(2), next: card(3)}));
        render();

        expect(text("SEC_Build_Next")).toContain("Do thing 3.");
        discardPeriodicTasks();
    }));

    it("reads the record again when the page is reopened", fakeAsync(() => {
        show();

        void TestBed.inject(Router).navigateByUrl("/");
        render();
        void harness.navigateByUrl("/build-assistant");
        tick();
        one("GET", STATE_URL).flush(state({last: card(2), next: card(3)}));
        answerChats();
        render();

        expect(text("SEC_Build_Next")).toContain("Do thing 3.");
        expect(whole()).toContain("bob chat");
        discardPeriodicTasks();
    }));

    it("shows the end without a next card", fakeAsync(() => {
        show(state({next: null}));

        expect(text("LBL_Build_Finished")).toContain("finished");
        expect(dom("BTN_Build_Confirm")).toBeNull();
    }));

    it("says so when a step has no picture or it cannot be loaded", fakeAsync(() => {
        show(state({last: card(1, null)}));
        expect(text("SEC_Build_Last")).toContain(
            "No separate picture is available",
        );
        expect(text("SEC_Build_Last")).not.toContain("book has no");

        dom("SEC_Build_Next")!
            .querySelector("img")!
            .dispatchEvent(new Event("error"));
        render();

        expect(text("SEC_Build_Next")).toContain("could not be loaded");
    }));

    it("retries Bob's provisioning through /start and then opens one chat", fakeAsync(() => {
        const noBob = (code: string) =>
            state({
                bobId: null,
                errors: [{component: "bob", code}],
            });
        show(noBob("model_missing"));
        expect(dom("BTN_Build_Start")).toBeNull();
        expect(whole()).not.toContain("bob chat");

        // The retry fails again: the same progress stays, the button stays.
        click("BTN_Build_Bob_Retry");
        const first = one("POST", START_URL);
        expect(first.request.body).toEqual({});
        first.flush(noBob("provisioning_failed"));
        render();
        expect(text("SEC_Build_Last")).toContain("Do thing 1.");
        expect(dom("BTN_Build_Bob_Retry")).not.toBeNull();
        expect(whole()).not.toContain("bob chat");

        // Then it works: Bob is back, same cards, no confirmation was sent.
        click("BTN_Build_Bob_Retry");
        one("POST", START_URL).flush(state());
        answerLists();
        answerChats();
        render();

        expect(text("SEC_Build_Last")).toContain("Do thing 1.");
        expect(text("SEC_Build_Next")).toContain("Do thing 2.");
        expect(whole()).toContain("bob chat");
        expect(dom("BTN_Build_Bob_Retry")).toBeNull();
        expect(count("POST", CHAT_URL)).toBe(0);
        expect(count("POST", CONFIRM_URL)).toBe(0);
        discardPeriodicTasks();
    }));

    it("asks for the picture of the cited book version only", fakeAsync(() => {
        show(state({sourceCommit: "aaaaaaaa1111"}));
        const next = () => dom("SEC_Build_Next")!.querySelector("img");
        expect(next()!.getAttribute("src")).toContain(
            "/build-assistant/images/img-2?v=aaaaaaaa",
        );
        expect(next()!.getAttribute("src")).not.toContain("aaaaaaaa1");

        // 404 staleImage: the book moved on after this excerpt was quoted.
        next()!.dispatchEvent(new Event("error"));
        render();
        expect(text("SEC_Build_Next")).toContain("could not be loaded");

        // A fresh version reuses the same image id and must be tried again.
        messages.next({chat_id: CHAT, is_user: false});
        tick(CHAT_REFRESH_DELAY_MS);
        one("GET", STATE_URL).flush(state({sourceCommit: "bbbbbbbb2222"}));
        render();

        expect(next()!.getAttribute("src")).toContain(
            "/images/img-2?v=bbbbbbbb",
        );
        expect(text("SEC_Build_Next")).not.toContain("could not be loaded");
        discardPeriodicTasks();
    }));

    it("keeps the cards when Bob is not available", fakeAsync(() => {
        show(
            state({
                bobId: null,
                errors: [{component: "bob", message: "No local model."}],
            }),
        );

        expect(whole()).toContain("No local model.");
        expect(dom("LBL_Bob_Unavailable")).not.toBeNull();
        // D26: Bob's composer repeats this sentence, so the two must stay the
        // same text. The constant is what the chat window shows.
        expect(dom("LBL_Bob_Unavailable")?.textContent?.trim()).toBe(
            BOB_UNAVAILABLE_TEXT,
        );
        expect(whole()).not.toContain("bob chat");
        expect(dom("SEC_Build_Next")).not.toBeNull();
    }));

    it("neither invents steps nor an end when the book cannot be read", fakeAsync(() => {
        show(
            state({
                last: null,
                next: null,
                errors: [{component: "book", message: "Book unreadable."}],
            }),
        );

        expect(whole()).toContain("Book unreadable.");
        expect(dom("LBL_Build_Finished")).toBeNull();
        expect(dom("SEC_Build_Next")).toBeNull();
        expect(whole()).toContain("bob chat");
    }));

    it("keeps Bob and the cards when the progress read fails (task-7 payload)", fakeAsync(() => {
        // Exactly what task-7 sends on a database read failure: HTTP 200,
        // started null and a coded progress error, with Bob and the book intact.
        show(
            state({
                started: null,
                last: null,
                next: null,
                errors: [{component: "progress", code: "readFailed"}],
            }),
        );

        expect(whole()).toContain("Saved progress:");
        expect(whole()).toContain("could not be read");
        expect(whole()).toContain("bob chat");
        expect(dom("LBL_Bob_Unavailable")).toBeNull();
        expect(dom("LBL_Build_Not_Started")).toBeNull();
        expect(dom("BTN_Build_Start")).toBeNull();
        expect(dom("BTN_Build_Confirm")).toBeNull();
        expect(dom("BTN_Build_Bob_Retry")).toBeNull();
        expect(dom("LBL_Build_Finished")).toBeNull();
        expect(dom("LBL_Build_Read_Error")).toBeNull();
        discardPeriodicTasks();
    }));

    it("claims nothing about progress that cannot be read", fakeAsync(() => {
        show(
            state({
                started: false,
                last: null,
                next: null,
                errors: [{component: "progress", message: "Database error."}],
            }),
        );

        expect(whole()).toContain("Database error.");
        expect(dom("LBL_Build_Not_Started")).toBeNull();
        expect(dom("BTN_Build_Start")).toBeNull();
        expect(dom("LBL_Build_Finished")).toBeNull();
    }));

    it("does not believe 'not started' beside an unassigned error", fakeAsync(() => {
        show(
            state({
                started: false,
                last: null,
                next: null,
                errors: ["Read failed."],
            }),
        );

        expect(whole()).toContain("Read failed.");
        expect(dom("LBL_Build_Not_Started")).toBeNull();
        expect(dom("BTN_Build_Start")).toBeNull();
    }));

    it("reads once more when Bob answered during a write", fakeAsync(() => {
        show();

        click("BTN_Build_Confirm");
        messages.next({chat_id: CHAT, is_user: false});
        tick(CHAT_REFRESH_DELAY_MS);
        one("GET", STATE_URL).flush(state());
        one("POST", CONFIRM_URL).flush(state({last: card(2), next: card(3)}));
        one("GET", STATE_URL).flush(state({last: card(3), next: card(4)}));
        render();

        expect(text("SEC_Build_Next")).toContain("Do thing 4.");
        discardPeriodicTasks();
    }));

    it("shows a failed read with a retry instead of an empty page", fakeAsync(() => {
        open();
        one("GET", STATE_URL).error(new ProgressEvent("error"));
        render();

        expect(text("LBL_Build_Read_Error")).toContain("could not be reached");
        click("BTN_Build_Retry");
        one("GET", STATE_URL).flush(state());
        answerLists();
        answerChats();
        expect(dom("LBL_Build_Read_Error")).toBeNull();
        discardPeriodicTasks();
    }));

    it("replaces a deep link to a deleted chat with Bob's chat", fakeAsync(() => {
        open(
            `/build-assistant/${BOB}/chat/dead0000-1111-4222-8333-444444444444`,
        );
        for (const request of http.match(
            (r) => r.method === "GET" && r.url.startsWith(`${CHAT_URL}/`),
        )) {
            request.flush(null, {status: 404, statusText: "Not Found"});
        }
        http.match((r) => r.url.startsWith(`${PERSONALITY_URL}/`)).forEach(
            (r) => r.flush(bob),
        );
        render();
        one("GET", STATE_URL).flush(state());
        answerLists();
        answerChats();
        render();

        expect(TestBed.inject(Router).url).toBe(
            `/build-assistant/${BOB}/chat/${CHAT}`,
        );
        discardPeriodicTasks();
    }));
});
