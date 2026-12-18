/**
 * `bob-demo` build variant of the Bob composer gate (ADR D26). Replaces
 * `bob-composer-gate.ts` through angular.json `fileReplacements`, so only this
 * build lets Bob's own chat read server-verified Bob readiness instead of the
 * key store. Eva, every other personality and all ordinary builds are
 * untouched.
 */
import {InjectionToken} from "@angular/core";

export const BOB_COMPOSER_GATE: boolean = true;

/** True only in the `bob-demo` build; injected so both builds are testable. */
export const BOB_COMPOSER_GATE_ENABLED = new InjectionToken<boolean>(
    "bobComposerGateEnabled",
    {
        providedIn: "root",
        factory: () => BOB_COMPOSER_GATE,
    },
);
