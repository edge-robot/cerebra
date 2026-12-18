/**
 * Chat font for the deep-chat element. Ordinary builds return `undefined`, so
 * deep-chat keeps its default (it then appends a Google Fonts <link> at
 * runtime). The `bob-demo` configuration swaps this file for
 * `deep-chat-font.bob-demo.ts` through angular.json `fileReplacements`.
 */
export const DEEP_CHAT_FONT_FAMILY: string | undefined = undefined;
