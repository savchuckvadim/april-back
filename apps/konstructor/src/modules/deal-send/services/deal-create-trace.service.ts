import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';
import {
    DEAL_CREATE_BITRIX_TIMEOUT_MS,
    describeDealSendError,
} from '../lib/deal-send-job.options';

/** Неделя: вкладку с несозданной сделкой оставляют открытой и на выходные. */
const TRACE_TTL_SEC = 7 * 24 * 60 * 60;
/** Попытка без итога дольше этого оборвалась вместе с процессом. */
const ABANDONED_AFTER_MS = 3 * 60_000;
/** Забрать попытку без ответа может один: второму хватит увидеть замок. */
const RETAKE_TTL_SEC = 2 * 60;

/** Попытка создать сделку одним нажатием. */
export interface DealCreateAttempt {
    domain: string;
    /** Ключ нажатия «Создать сделку»: один на все повторы. */
    requestKey: string;
    /** Кто ведёт попытку: operationId задания или свой номер у запроса. */
    owner: string;
}

/** Что известно о создании сделки этим ключом. */
export type DealCreateTrace =
    /** Попытка наша: можно создавать. */
    | { kind: 'taken' }
    /** Сделка уже создана. */
    | { kind: 'created'; dealId: number }
    /** Сделку прямо сейчас создаёт другой запрос. */
    | { kind: 'busy' }
    /** Прошлая попытка осталась без ответа Битрикса с этого момента. */
    | { kind: 'unknown'; since: number };

type StoredTrace =
    | { state: 'pending'; owner: string; at: number }
    | { state: 'unknown'; at: number };

export const dealCreateTraceKey = (
    domain: string,
    requestKey: string,
): string => `konstructor:deal-send:create:${domain}:${requestKey}`;

const readStored = (value: string): StoredTrace | null => {
    try {
        return JSON.parse(value) as StoredTrace;
    } catch {
        // запись прежней версии бэка: просто «pending», живёт две минуты
        return null;
    }
};

const toTrace = (value: string | null, owner: string): DealCreateTrace => {
    if (!value) return { kind: 'busy' };
    const dealId = Number(value);
    if (dealId > 0) return { kind: 'created', dealId };

    const stored = readStored(value);
    if (stored?.state === 'unknown') {
        return { kind: 'unknown', since: stored.at };
    }
    // своя же попытка без итога: процесс упал, задание начато заново. Запрос
    // мог уйти, и ответа на него ждали бы до конца срока
    const isAbandoned =
        stored?.state === 'pending' &&
        (stored.owner === owner || Date.now() - stored.at > ABANDONED_AFTER_MS);
    return isAbandoned
        ? { kind: 'unknown', since: stored.at + DEAL_CREATE_BITRIX_TIMEOUT_MS }
        : { kind: 'busy' };
};

/**
 * След попыток создать сделку: Redis помнит по ключу нажатия, что с ней стало.
 * Попытка без ответа Битрикса из следа не пропадает: повтор увидит её и
 * сначала поищет сделку.
 */
@Injectable()
export class DealCreateTraceService {
    private readonly logger = new Logger(DealCreateTraceService.name);

    constructor(private readonly redisService: RedisService) {}

    /** Начать попытку или узнать, чем кончилась прошлая. */
    async take(attempt: DealCreateAttempt): Promise<DealCreateTrace> {
        const claimed = await this.redis().set(
            this.keyOf(attempt),
            this.pendingBy(attempt.owner),
            'EX',
            TRACE_TTL_SEC,
            'NX',
        );
        if (claimed === 'OK') return { kind: 'taken' };
        return toTrace(
            await this.redis().get(this.keyOf(attempt)),
            attempt.owner,
        );
    }

    /** Забрать попытку без ответа себе; false — её уже забрал другой. */
    async retake(attempt: DealCreateAttempt, since: number): Promise<boolean> {
        const claimed = await this.redis().set(
            `${this.keyOf(attempt)}:retake:${since}`,
            attempt.owner,
            'EX',
            RETAKE_TTL_SEC,
            'NX',
        );
        if (claimed !== 'OK') return false;
        // пока шёл поиск, попытку мог закончить другой
        const trace = toTrace(
            await this.redis().get(this.keyOf(attempt)),
            attempt.owner,
        );
        if (trace.kind !== 'unknown' || trace.since !== since) return false;
        await this.redis().set(
            this.keyOf(attempt),
            this.pendingBy(attempt.owner),
            'EX',
            TRACE_TTL_SEC,
        );
        return true;
    }

    /** Сделка есть: повтор вернёт её номер. */
    async created(attempt: DealCreateAttempt, dealId: number): Promise<void> {
        await this.keep(attempt, `сделка ${dealId} создана`, key =>
            this.redis().set(key, String(dealId), 'EX', TRACE_TTL_SEC),
        );
    }

    /** Битрикс не ответил: сделка могла появиться. */
    async unknown(attempt: DealCreateAttempt): Promise<void> {
        const stored: StoredTrace = { state: 'unknown', at: Date.now() };
        await this.keep(attempt, 'исход создания неизвестен', key =>
            this.redis().set(key, JSON.stringify(stored), 'EX', TRACE_TTL_SEC),
        );
    }

    /** Сделки точно нет: следующая попытка создаёт сразу. */
    async release(attempt: DealCreateAttempt): Promise<void> {
        await this.keep(attempt, 'сделка не создана', key =>
            this.redis().del(key),
        );
    }

    /**
     * Итог попытки. Сбой Redis наружу не уходит: сделка к этому моменту может
     * уже быть, и ошибка лишила бы фронт её номера.
     */
    private async keep(
        attempt: DealCreateAttempt,
        outcome: string,
        write: (key: string) => Promise<unknown>,
    ): Promise<void> {
        try {
            await write(this.keyOf(attempt));
        } catch (error) {
            this.logger.warn(
                `${attempt.domain}: ${outcome}, след попытки ${attempt.requestKey} не записан — ${describeDealSendError(error)}`,
            );
        }
    }

    private keyOf({ domain, requestKey }: DealCreateAttempt): string {
        return dealCreateTraceKey(domain, requestKey);
    }

    private pendingBy(owner: string): string {
        const stored: StoredTrace = { state: 'pending', owner, at: Date.now() };
        return JSON.stringify(stored);
    }

    private redis() {
        return this.redisService.getClient();
    }
}
