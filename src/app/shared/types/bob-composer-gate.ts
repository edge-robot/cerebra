/**
 * Build-time switch for Bob's own composer gate (ADR D26). Ordinary builds use
 * this file and keep the key-store gate for every chat. The `bob-demo`
 * configuration swaps it for `bob-composer-gate.bob-demo.ts` through
 * angular.json `fileReplacements`; there is no runtime switch.
 *
 * Pattern: the same file-replacement flag as `ros-transport-mode.ts` (D21),
 * exposed through an injection token so a spec can state which build it tests
 * without rebuilding the application.
 */
import {InjectionToken} from "@angular/core";

export const BOB_COMPOSER_GATE: boolean = false;

/** True only in the `bob-demo` build; injected so both builds are testable. */
export const BOB_COMPOSER_GATE_ENABLED = new InjectionToken<boolean>(
    "bobComposerGateEnabled",
    {
        providedIn: "root",
        factory: () => BOB_COMPOSER_GATE,
    },
);
