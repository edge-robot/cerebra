import {Component, CUSTOM_ELEMENTS_SCHEMA} from "@angular/core";
import {TestBed} from "@angular/core/testing";
import {DeepChatFontDirective} from "./deep-chat-font.directive";

@Component({
    template: "<deep-chat></deep-chat>",
    imports: [DeepChatFontDirective],
    schemas: [CUSTOM_ELEMENTS_SCHEMA],
})
class HostComponent {}

describe("DeepChatFontDirective (ordinary build)", () => {
    it("leaves chatStyle untouched when no font family is configured", () => {
        const fixture = TestBed.createComponent(HostComponent);
        const el = fixture.nativeElement.querySelector("deep-chat");
        expect(el.chatStyle).toBeUndefined();
    });
});
