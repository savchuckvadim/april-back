/**
 * Константы подключения склейки записей к первичному разбору звонка: как
 * подписана запись-пометка ранней записи в `ais` и из чего собирается номер
 * задания на разбор главной записи.
 *
 * Чистые константы: без DI, Bitrix и Prisma.
 */

/** Поставщик и модель записи-пометки ранней записи разговора (колонки provider и model). */
export const CONVERSATION_RECORD_PROVIDER = 'call-report-conversation';

/** Приложение, создавшее запись-пометку (колонка app). */
export const CONVERSATION_RECORD_APP = 'call-report';

/** Статус записи-пометки: она готова с момента создания. */
export const CONVERSATION_RECORD_STATUS = 'done';

/**
 * Слово в номере задания на разбор главной записи:
 * `…:analyze:conversation-<главная>-<номера записей через _>`.
 */
export const CONVERSATION_JOB_ID_WORD = 'conversation';

/** Начало номера задания очереди разбора звонков. */
export const CONVERSATION_JOB_ID_PREFIX = 'call-report';

/** Стадия очереди, на которой ставится разбор главной записи. */
export const CONVERSATION_JOB_ID_STAGE = 'analyze';
