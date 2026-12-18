import {ROS_TRANSPORT_MODE} from "./ros-transport-mode";
import {createBobRos} from "./ros.service";
import {RosLocation, RosUrlError, resolveRosUrl} from "./ros-url";

class FakeWebSocket {
    static instances: string[] = [];
    readyState = 0;
    onopen: (() => void) | null = null;
    onclose: (() => void) | null = null;
    onerror: (() => void) | null = null;
    onmessage: (() => void) | null = null;
    constructor(readonly url: string) {
        FakeWebSocket.instances.push(url);
    }
    addEventListener(): void {}
    removeEventListener(): void {}
    send(): void {}
    close(): void {}
}

/** roslib loads its transport lazily; give it time, then assert. */
async function settle(): Promise<void> {
    for (let i = 0; i < 20; i++) {
        await new Promise((resolve) => setTimeout(resolve, 10));
    }
}

const loc = (protocol: string, host: string): RosLocation => ({
    protocol,
    host,
    hostname: host.replace(/:\d+$/, ""),
});

describe("resolveRosUrl", () => {
    it("ordinary builds are compiled in default mode", () => {
        expect(ROS_TRANSPORT_MODE).toBe("default");
    });

    it("keeps the unchanged default URLs", () => {
        const http = loc("http:", "robot.local");
        const https = loc("https:", "robot.local");
        expect(resolveRosUrl(http, "default")).toBe("ws://robot.local:9090");
        expect(resolveRosUrl(https, "default")).toBe("ws://robot.local:9090");
        expect(resolveRosUrl(https, "default", "auto")).toBe(
            "wss://robot.local:9090",
        );
        // The default URL ignores the page port, as before.
        expect(resolveRosUrl(loc("http:", "robot.local:4200"), "default")).toBe(
            "ws://robot.local:9090",
        );
    });

    it("maps HTTP and HTTPS to ws and wss on the page authority", () => {
        expect(resolveRosUrl(loc("http:", "pib"), "bob")).toBe(
            "ws://pib/bob/ros",
        );
        expect(resolveRosUrl(loc("https:", "pib.example"), "bob")).toBe(
            "wss://pib.example/bob/ros",
        );
    });

    it("keeps an explicit page port", () => {
        expect(resolveRosUrl(loc("http:", "pib:8443"), "bob")).toBe(
            "ws://pib:8443/bob/ros",
        );
        expect(resolveRosUrl(loc("https:", "10.0.0.5:8443"), "bob")).toBe(
            "wss://10.0.0.5:8443/bob/ros",
        );
    });

    it("accepts bracketed IPv6 literals with and without a port", () => {
        expect(resolveRosUrl(loc("http:", "[::1]"), "bob")).toBe(
            "ws://[::1]/bob/ros",
        );
        expect(resolveRosUrl(loc("https:", "[fe80::1]:8443"), "bob")).toBe(
            "wss://[fe80::1]:8443/bob/ros",
        );
    });

    it("rejects unsupported schemes", () => {
        for (const protocol of ["file:", "ftp:", "ws:", "wss:", "about:", ""]) {
            expect(() => resolveRosUrl(loc(protocol, "pib"), "bob"))
                .withContext(protocol)
                .toThrowError(RosUrlError);
        }
    });

    it("rejects a missing or malformed authority", () => {
        const bad = [
            "",
            "user@pib",
            "pib/path",
            "pib?x",
            "pib#x",
            "pi b",
            "::1",
            "[::1",
            "pib:",
            "pib:abc",
            ":8443",
            "pib:0",
            "pib:65536",
            "pib:123456",
            "-pib",
        ];
        for (const host of bad) {
            expect(() => resolveRosUrl(loc("http:", host), "bob"))
                .withContext(host)
                .toThrowError(RosUrlError);
        }
        expect(() =>
            resolveRosUrl({protocol: "http:", hostname: "pib"}, "bob"),
        ).toThrowError(RosUrlError);
    });

    it("rejects the legacy port 9090, even with leading zeros", () => {
        for (const host of ["pib:9090", "[::1]:9090", "pib:09090"]) {
            expect(() => resolveRosUrl(loc("http:", host), "bob"))
                .withContext(host)
                .toThrowError(RosUrlError);
        }
    });
});

describe("createBobRos (actual socket creation)", () => {
    let originalWebSocket: typeof WebSocket;

    beforeEach(() => {
        originalWebSocket = window.WebSocket;
        FakeWebSocket.instances = [];
        window.WebSocket = FakeWebSocket as unknown as typeof WebSocket;
    });

    afterEach(() => {
        window.WebSocket = originalWebSocket;
    });

    it("opens exactly one socket on the same-origin path", async () => {
        createBobRos(loc("https:", "pib:8443"));
        await settle();
        expect(FakeWebSocket.instances).toEqual(["wss://pib:8443/bob/ros"]);
    });

    it("opens no socket for refused origins and never tries 9090", async () => {
        spyOn(console, "error");
        for (const l of [
            loc("file:", "pib"),
            loc("http:", ""),
            loc("http:", "pib:9090"),
        ]) {
            createBobRos(l);
        }
        await settle();
        expect(FakeWebSocket.instances).toEqual([]);
    });
});
