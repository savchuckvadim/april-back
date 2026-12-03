/**
 * Константы режима «несколько записей — один разговор»: окно между записями,
 * допуск на наложение, предел записей в разговоре и сколько текста идёт в
 * проверку моделью. Окно по умолчанию — из правила настройки вендора
 * (CALL_CONVERSATION_WINDOW_MIN): одно место правды, константа приложения
 * только повторяет умолчание. Действующее значение читает сервис склейки.
 *
 * Чистые константы: без DI, Bitrix и Prisma.
 */
import { CONVERSATION_SEC_PER_MINUTE } from '@lib/call-lib';
import { LLM_INTEGER_SETTING_RULES } from '@lib/vendor-settings';

/** Окно между записями по умолчанию, минут. */
export const CONVERSATION_WINDOW_MIN =
    LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_WINDOW_MIN.defaultValue;

/** Окно между записями по умолчанию, секунд. */
export const CONVERSATION_WINDOW_SEC =
    CONVERSATION_WINDOW_MIN * CONVERSATION_SEC_PER_MINUTE;

/** Допуск на наложение соседних записей по времени, секунд. */
export const CONVERSATION_OVERLAP_TOLERANCE_SEC = 60;

/** Записей в одном разговоре не больше: длиннее цепочка — это не разговор. */
export const CONVERSATION_MAX_RECORDS = 5;

/**
 * Сколько знаков конца предыдущей записи и начала следующей идёт в проверку
 * моделью «это продолжение?» — по стольку на каждую сторону.
 */
export const CONVERSATION_CHECK_EDGE_CHARS = 2_000;

/** Пояснение модели в ответе проверки обрезается до стольких знаков. */
export const CONVERSATION_REASON_MAX_CHARS = 300;
