/**
 * Константы режима «несколько записей — один разговор»: окно между записями
 * (одной сущности CRM и разных), допуск на наложение, предел записей в
 * разговоре и сколько текста идёт в проверку моделью. Окно по умолчанию — из правила настройки вендора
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

/**
 * Самая длинная пауза между записями РАЗНЫХ сущностей CRM по умолчанию, минут
 * (перезвон из другой карточки; настройка
 * CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN, режим —
 * CALL_CONVERSATION_OTHER_ENTITY_MODE, по умолчанию выключен). Менеджер
 * перезвонил клиенту из контакта вместо сделки или из другой сделки — звонки
 * привязались к разным сущностям. Такие записи встают в цепочку только при
 * короткой паузе (перезвон после технического сбоя — пара минут), а один ли
 * это разговор, окончательно решает проверка моделью. Записи одной сущности
 * связываются по окну CALL_CONVERSATION_WINDOW_MIN; если оно уже — для
 * разных сущностей действует оно.
 */
export const CONVERSATION_OTHER_ENTITY_GAP_MIN =
    LLM_INTEGER_SETTING_RULES.CALL_CONVERSATION_OTHER_ENTITY_WINDOW_MIN
        .defaultValue;

/** То же в секундах. */
export const CONVERSATION_OTHER_ENTITY_GAP_SEC =
    CONVERSATION_OTHER_ENTITY_GAP_MIN * CONVERSATION_SEC_PER_MINUTE;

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
