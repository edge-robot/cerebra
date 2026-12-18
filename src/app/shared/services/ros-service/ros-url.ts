/**
 * Browser-side rosbridge URL selection (ADR D21).
 *
 * "default" keeps the historical `<scheme>://<hostname>:9090` URL byte for
 * byte. "bob" is compiled in only by the `bob-demo` build configuration and
 * always uses the page authority (including its port) plus the exact path
 * `/bob/ros`, so one restricted origin serves UI, API and ROS and the browser
 * never contacts host port 9090.
 *
 * Pattern: one pure function shared by every ROS client, so a client cannot
 * forget the rule. Bob input that is not safe throws {@link RosUrlError};
 * callers must then open no socket and must not fall back to port 9090.
 */

export type RosTransportMode = "default" | "bob";

/** The subset of `Location` this module reads. */
export interface RosLocation {
    protocol: string;
    hostname: string;
    host?: string;
}

export const LEGACY_ROSBRIDGE_PORT = "9090";
export const BOB_ROS_PATH = "/bob/ros";

export class RosUrlError extends Error {
    constructor(message: string) {
        super(message);
        this.name = "RosUrlError";
    }
}

// Bracketed IPv6 literal or a DNS/IPv4 name, then an optional numeric port.
// Rejects userinfo, paths, whitespace and empty authorities by construction.
const AUTHORITY =
    /^(\[[0-9A-Fa-f:.]+\]|[A-Za-z0-9](?:[A-Za-z0-9._-]*[A-Za-z0-9])?)(?::([0-9]{1,5}))?$/;

/**
 * Returns the rosbridge WebSocket URL for `location`.
 * @param location page location (`protocol`, `hostname`, and `host` for Bob)
 * @param mode transport mode compiled into this build
 * @param legacyScheme default mode only: "auto" maps https to wss (the
 *   Blockly model list did so before), "ws" always uses ws (RosService and
 *   the microphone client did so before)
 * @throws RosUrlError in Bob mode for an unsupported scheme, missing or
 *   malformed authority, or port 9090
 */
export function resolveRosUrl(
    location: RosLocation,
    mode: RosTransportMode,
    legacyScheme: "ws" | "auto" = "ws",
): string {
    if (mode === "default") {
        const scheme =
            legacyScheme === "auto" && location.protocol === "https:"
                ? "wss"
                : "ws";
        return `${scheme}://${location.hostname}:${LEGACY_ROSBRIDGE_PORT}`;
    }

    let scheme: "ws" | "wss";
    if (location.protocol === "http:") {
        scheme = "ws";
    } else if (location.protocol === "https:") {
        scheme = "wss";
    } else {
        throw new RosUrlError("Unsupported page scheme for Bob ROS transport");
    }

    const host = location.host;
    if (typeof host !== "string" || host.length === 0) {
        throw new RosUrlError("Missing page authority for Bob ROS transport");
    }
    const match = AUTHORITY.exec(host);
    if (!match) {
        throw new RosUrlError("Malformed page authority for Bob ROS transport");
    }
    const port = match[2];
    if (port !== undefined) {
        const value = Number(port);
        if (value < 1 || value > 65535) {
            throw new RosUrlError("Page port out of range");
        }
        if (value === Number(LEGACY_ROSBRIDGE_PORT)) {
            throw new RosUrlError(
                "Bob ROS transport must not use the legacy rosbridge port",
            );
        }
    }
    return `${scheme}://${host}${BOB_ROS_PATH}`;
}
