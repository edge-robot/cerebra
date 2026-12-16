/**
 * Client of the task-7 build-assistant contract (tasks-002, ADR D11-D13).
 * Pattern: stateless gateway. The robot holds the only progress record, so
 * nothing here is cached, and nothing missing from an answer is made up.
 */
import {Injectable} from "@angular/core";
import {Observable, map, timeout} from "rxjs";
import {ApiService} from "../shared/services/api.service";

export const BUILD_ASSISTANT_URL = "/build-assistant";
export const BUILD_ASSISTANT_TIMEOUT_MS = 30_000;

/** One book section as ADR D12 describes it. */
export interface BuildCard {
    id: string;
    book: string;
    section: string;
    page: string;
    excerpt: string;
    imageId: string | null;
    /** Confirmation date (YYYY-MM-DD), on the last confirmed step only. */
    date: string | null;
}

export type BuildErrorComponent = "bob" | "book" | "progress" | "general";

export interface BuildError {
    component: BuildErrorComponent;
    message: string;
}

export interface BuildState {
    project: string;
    started: boolean;
    last: BuildCard | null;
    next: BuildCard | null;
    sourceCommit: string | null;
    bobId: string | null;
    errors: BuildError[];
}

@Injectable({providedIn: "root"})
export class BuildAssistantService {
    constructor(private readonly apiService: ApiService) {}

    /** Output: the current state, read from the robot. */
    state(): Observable<BuildState> {
        return this.parsed(this.apiService.get(`${BUILD_ASSISTANT_URL}/state`));
    }

    /** Starts the EDU head build; idempotent. Output: the new state. */
    start(): Observable<BuildState> {
        return this.parsed(
            this.apiService.post(`${BUILD_ASSISTANT_URL}/start`, {}),
        );
    }

    /**
     * Input: the last confirmed step id the builder saw (null before the first
     * one) and the step being confirmed. Output: the new state; 409 if stale.
     */
    confirm(expectedStep: string | null, step: string): Observable<BuildState> {
        return this.parsed(
            this.apiService.post(`${BUILD_ASSISTANT_URL}/confirm`, {
                expectedStep,
                step,
            }),
        );
    }

    /** Input: a catalogue image id. Output: its local URL. */
    imageUrl(imageId: string): string {
        return `${
            this.apiService.baseUrl
        }${BUILD_ASSISTANT_URL}/images/${encodeURIComponent(imageId)}`;
    }

    private parsed(request: Observable<unknown>): Observable<BuildState> {
        return request.pipe(
            timeout({first: BUILD_ASSISTANT_TIMEOUT_MS}),
            map(parseBuildState),
        );
    }
}

/** Input: an answer body. Output: the state; throws if it is not one. */
export function parseBuildState(raw: unknown): BuildState {
    const body = raw as Record<string, unknown> | null;
    if (!body || typeof body["started"] !== "boolean") {
        throw new Error("not a build state");
    }
    const errors = Array.isArray(body["errors"])
        ? body["errors"].map(parseError)
        : [];
    const card = (key: "last" | "next"): BuildCard | null => {
        if (body[key] == null) {
            return null;
        }
        const parsed = parseCard(body[key]);
        if (!parsed) {
            errors.push({
                component: "book",
                message: `The book entry for the ${key} step is incomplete.`,
            });
        }
        return parsed;
    };
    return {
        project: textOr(body["project"], "EDU/head"),
        started: body["started"],
        last: card("last"),
        next: card("next"),
        sourceCommit: textOr(body["sourceCommit"], "") || null,
        bobId: textOr(body["bobId"], "") || null,
        errors,
    };
}

function textOr(value: unknown, fallback: string): string {
    return typeof value === "string" ? value : fallback;
}

function parseCard(raw: unknown): BuildCard | null {
    const card = (raw ?? {}) as Record<string, unknown>;
    const text = (key: string) =>
        typeof card[key] === "string" || typeof card[key] === "number"
            ? String(card[key])
            : "";
    const [id, book, section, page, excerpt] = [
        "id",
        "book",
        "section",
        "page",
        "excerpt",
    ].map(text);
    if (!id || !book || !section || !page || !excerpt) {
        return null;
    }
    return {
        id,
        book,
        section,
        page,
        excerpt,
        imageId: text("imageId") || null,
        date: text("date") || null,
    };
}

function parseError(raw: unknown): BuildError {
    if (typeof raw === "string") {
        return {component: "general", message: raw};
    }
    const error = (raw ?? {}) as Record<string, unknown>;
    const component = ["bob", "book", "progress"].includes(
        String(error["component"]),
    )
        ? (error["component"] as BuildErrorComponent)
        : "general";
    return {
        component,
        message:
            textOr(error["message"], "") ||
            textOr(error["code"], "") ||
            "Unnamed error",
    };
}
