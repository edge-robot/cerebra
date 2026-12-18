import {Directive, ElementRef} from "@angular/core";
import {DEEP_CHAT_FONT_FAMILY} from "./deep-chat-font";

/**
 * Sets deep-chat's font family before its first render (task-17).
 *
 * deep-chat appends a fonts.googleapis.com <link> in its first render unless a
 * non-default font family is already set. That render happens when the element
 * is attached, before the component's `ngAfterViewInit`. A directive
 * constructor runs while the template is created, before the host is attached,
 * so the value is in place in time. Ordinary builds have no font family
 * (`DEEP_CHAT_FONT_FAMILY` is undefined) and this directive does nothing.
 */
// The selector must be the element itself: it has to run for every <deep-chat>.
// eslint-disable-next-line @angular-eslint/directive-selector
@Directive({selector: "deep-chat", standalone: true})
export class DeepChatFontDirective {
    constructor(el: ElementRef<HTMLElement & {chatStyle?: unknown}>) {
        if (DEEP_CHAT_FONT_FAMILY) {
            el.nativeElement.chatStyle = {fontFamily: DEEP_CHAT_FONT_FAMILY};
        }
    }
}
