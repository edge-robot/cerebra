import {DEEP_CHAT_FONT_FAMILY as ORDINARY} from "./deep-chat-font";
import {DEEP_CHAT_FONT_FAMILY as BOB} from "./deep-chat-font.bob-demo";

describe("deep-chat font selection (task-17)", () => {
    it("leaves ordinary builds on the deep-chat default", () => {
        expect(ORDINARY).toBeUndefined();
    });

    it("gives the bob-demo build a non-default system stack without web fonts", () => {
        expect(BOB).toBeTruthy();
        expect(BOB).not.toContain("Inter");
        expect(BOB).not.toMatch(/https?:|url\(/);
    });
});
