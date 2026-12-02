/**
 * Константы сервиса «источник разбора» (склейка записей): в каком отрезке
 * времени искать соседние записи, сколько попыток на проверку пары моделью и
 * как долго живёт кэш проверок. Окно между записями, предел записей и объём
 * текста для проверки — в conversation.const.ts.
 *
 * Чистые константы: без DI, Bitrix и Prisma.
 */
import {
    CONVERSATION_MS_PER_SEC,
    CONVERSATION_SEC_PER_MINUTE,
} from '@lib/call-lib';

/** Минут в часе. */
const MINUTES_PER_HOUR = 60;

/** Часов в сутках. */
const HOURS_PER_DAY = 24;

/** Секунд в сутках. */
const SEC_PER_DAY =
    HOURS_PER_DAY * MINUTES_PER_HOUR * CONVERSATION_SEC_PER_MINUTE;

/** Соседние записи ищем в отрезке «время звонка-якоря ± столько часов». */
export const CONVERSATION_CANDIDATE_RADIUS_HOURS = 12;

/** То же в миллисекундах. */
export const CONVERSATION_CANDIDATE_RADIUS_MS =
    CONVERSATION_CANDIDATE_RADIUS_HOURS *
    MINUTES_PER_HOUR *
    CONVERSATION_SEC_PER_MINUTE *
    CONVERSATION_MS_PER_SEC;

/** Запросов на проверку одной пары, не больше: первый и один повтор. */
export const CONVERSATION_CHECK_MAX_ATTEMPTS = 2;

/** Срок жизни ответа проверки пары в кэше, секунд (30 суток). */
export const CONVERSATION_CHECK_CACHE_TTL_SEC = 30 * SEC_PER_DAY;

/** Начало ключа кэша проверок пар записей. */
export const CONVERSATION_CHECK_CACHE_KEY_PREFIX =
    'event-sales:conversation-check';

/**
 * Версия задания «это продолжение?» в ключе кэша: сменили текст задания или
 * правило разбора ответа — подняли версию, и старые ответы не читаются.
 * v2 (02.12.2026): договорённость перезвонить через несколько минут из-за
 * технической проблемы — продолжение; записи могут быть привязаны к разным
 * сущностям CRM.
 */
export const CONVERSATION_CHECK_VERSION = 'v2';

/** Сколько записей должно быть в разговоре, чтобы это был разговор, а не одиночная запись. */
export const CONVERSATION_MIN_RECORDS = 2;
