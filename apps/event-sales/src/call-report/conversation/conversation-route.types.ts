import type { ConversationResolution } from './conversation-source.types';

/**
 * Что конвейеру делать с записью на стадии ANALYZE (склейка записей):
 * разбирать как одиночную, как главную запись разговора или не разбирать,
 * потому что запись — ранняя в разговоре и разбор у главной.
 */
export type ConversationRoute =
    /** Одиночная запись, режим выключен или сбой — всё как раньше. */
    | { kind: 'single' }
    /** Ранняя запись: отдельно не разбирается, разбор главной поставлен в очередь. */
    | { kind: 'early'; mainTranscriptionId: string }
    /** Главная запись: разбор по склеенной расшифровке всего разговора. */
    | { kind: 'main'; resolution: ConversationResolution };

/** Одиночная запись. */
export const SINGLE_ROUTE: ConversationRoute = { kind: 'single' };
