/**
 * Turns a failed request into words a builder can act on (tasks-002 task-8,
 * ADR D13). Pattern: one pure mapping function shared by dialog and view.
 */
import {HttpErrorResponse} from "@angular/common/http";
import {TimeoutError} from "rxjs";

export interface RequestFailure {
    reason: string;
    /** True when the server may have carried out the write nevertheless. */
    outcomeUnknown: boolean;
}

/** Input: whatever a request threw. Output: reason and whether it is certain. */
export function describeRequestError(error: unknown): RequestFailure {
    if (error instanceof TimeoutError) {
        return {reason: "no answer in time", outcomeUnknown: true};
    }
    if (error instanceof HttpErrorResponse) {
        if (error.status === 0) {
            return {
                reason: "the robot could not be reached (network error)",
                outcomeUnknown: true,
            };
        }
        if (error.status >= 500) {
            return {
                reason: `server error (${error.status})`,
                outcomeUnknown: true,
            };
        }
        if (error.status >= 400 && error.status !== 408) {
            const detail = serverMessages(error.error).join(" ");
            return {
                reason: detail || `the request was rejected (${error.status})`,
                outcomeUnknown: false,
            };
        }
    }
    return {reason: "the answer could not be read", outcomeUnknown: true};
}

/** Text of a JSON error body such as {"channel": ["..."]} or {"error": "..."}. */
function serverMessages(body: unknown): string[] {
    if (body == null || typeof body !== "object") {
        return [];
    }
    return Object.values(body)
        .flat()
        .filter((value): value is string => typeof value === "string");
}
