/**
 * Offline check that the `bob-demo` build really swaps every build-specific
 * file (ADR D21, D24, D26). A minified production bundle inlines a boolean
 * flag with nothing left to grep for, so the wiring is verified here against
 * angular.json and the files it names, before any build.
 *
 * Run: node scripts/check-bob-demo-replacements.mjs
 * Exit 0 when every replacement is declared and both variants exist; 1 with the
 * missing or unexpected entry named.
 */
import {readFileSync, existsSync} from "node:fs";

const EXPECTED = [
    [
        "src/app/shared/services/ros-service/ros-transport-mode.ts",
        "src/app/shared/services/ros-service/ros-transport-mode.bob-demo.ts",
    ],
    [
        "src/app/voice-assistant/voice-assistant-chat/chat-window-deep-chat/deep-chat-font.ts",
        "src/app/voice-assistant/voice-assistant-chat/chat-window-deep-chat/deep-chat-font.bob-demo.ts",
    ],
    [
        "src/app/shared/types/bob-composer-gate.ts",
        "src/app/shared/types/bob-composer-gate.bob-demo.ts",
    ],
];

const problems = [];
const angular = JSON.parse(readFileSync("angular.json", "utf8"));
const configurations =
    angular.projects?.cerebra?.architect?.build?.configurations ?? {};
const declared = configurations["bob-demo"]?.fileReplacements ?? [];

for (const [replace, withFile] of EXPECTED) {
    const entry = declared.find((item) => item.replace === replace);
    if (!entry) {
        problems.push(`bob-demo does not replace ${replace}`);
    } else if (entry.with !== withFile) {
        problems.push(`${replace} is replaced with ${entry.with}`);
    }
    for (const file of [replace, withFile]) {
        if (!existsSync(file)) {
            problems.push(`missing file ${file}`);
        }
    }
}

// An ordinary production build must keep every default file.
if ((configurations.production?.fileReplacements ?? []).length > 0) {
    problems.push("the production configuration replaces files");
}

// The gate itself: default off, bob-demo on. Read as text, so this check needs
// no bundler and states exactly what each build compiles.
const gateValue = (file) =>
    /export const BOB_COMPOSER_GATE: boolean = (true|false);/.exec(
        readFileSync(file, "utf8"),
    )?.[1];
if (gateValue("src/app/shared/types/bob-composer-gate.ts") !== "false") {
    problems.push("the default build does not have the Bob gate off");
}
if (gateValue("src/app/shared/types/bob-composer-gate.bob-demo.ts") !== "true") {
    problems.push("the bob-demo build does not have the Bob gate on");
}

if (problems.length > 0) {
    console.error(`bob-demo build wiring is wrong:\n- ${problems.join("\n- ")}`);
    process.exit(1);
}
console.log(
    `bob-demo replaces ${EXPECTED.length} files; Bob composer gate off by default, on in bob-demo.`,
);
