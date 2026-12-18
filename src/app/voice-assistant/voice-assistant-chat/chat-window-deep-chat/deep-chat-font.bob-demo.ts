/**
 * Bob demo replacement for `deep-chat-font.ts` (story-028/029, task-17).
 * deep-chat injects a fonts.googleapis.com stylesheet whenever no font family
 * is set (or it equals its default "Inter"). A non-default system stack stops
 * that request; the Bob customer network has no external access. System
 * fonts cover German umlauts.
 */
export const DEEP_CHAT_FONT_FAMILY: string | undefined =
    "system-ui, -apple-system, 'Segoe UI', Roboto, 'Helvetica Neue', Arial, sans-serif";
