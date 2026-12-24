/**
 * Хранилище места фона портала — порт. Реализация на Redis —
 * {@link RedisBitrixLaneStore}; в тестах — память.
 *
 * Любой метод может бросить ошибку (Redis недоступен): что тогда делать,
 * решает сервис места — идти без очереди.
 */

/** Что ответило хранилище на попытку фона занять место. */
export const BITRIX_LANE_TAKE = {
    /** Место твоё: запрос идёт, release — в finally. */
    taken: 'taken',
    /** Впереди в очереди есть другой ждущий фон. */
    queued: 'queued',
    /** У портала в полёте тяжёлый запрос, которого ждёт человек, — фон уступает. */
    interactive: 'interactive',
    /** Место держит другой фоновый запрос. */
    busy: 'busy',
} as const;

export type BitrixLaneTake =
    (typeof BITRIX_LANE_TAKE)[keyof typeof BITRIX_LANE_TAKE];

export interface BitrixLaneTakeInput {
    domain: string;
    /** Токен ждущего: один на всё ожидание одного запроса. */
    token: string;
    nowMs: number;
    /** Срок аренды места, если оно достанется. */
    leaseMs: number;
}

export interface BitrixLaneMarkInput {
    domain: string;
    token: string;
    nowMs: number;
    /** Срок отметки: упавший процесс не держит фон вечно. */
    leaseMs: number;
}

export abstract class BitrixLaneStore {
    /**
     * Одна попытка фона. Атомарно: встать в очередь (или продлить свою
     * живость), вычеркнуть ушедших, и если ты первый, у портала нет
     * человека в полёте и место свободно — занять место и выйти из очереди.
     */
    abstract takeSlot(input: BitrixLaneTakeInput): Promise<BitrixLaneTake>;

    /**
     * Освободить место — только своё. false — аренда истекла раньше и
     * место уже не наше.
     */
    abstract releaseSlot(domain: string, token: string): Promise<boolean>;

    /** Выйти из очереди, не дождавшись места. */
    abstract leaveQueue(domain: string, token: string): Promise<void>;

    /**
     * Отметить в полёте тяжёлый запрос, которого ждёт человек (интерактив
     * или фон с `awaitedByPerson`).
     */
    abstract markInteractive(input: BitrixLaneMarkInput): Promise<void>;

    /** Снять отметку запроса человека. */
    abstract unmarkInteractive(domain: string, token: string): Promise<void>;
}
