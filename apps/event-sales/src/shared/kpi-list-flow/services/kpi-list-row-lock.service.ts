import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import { RedisService } from '@lib/core/redis/redis.service';

/**
 * Замок строки списка «ОП KPI» / «ОП История» на время «прочитать целиком
 * → переписать целиком» (`lists.element.update` стирает непереданное).
 * Без замка два писателя одной строки теряют запись друг друга: дописка
 * ссылки смарта (SideFlowKpiRowBinderService) и «Изменить признаки»
 * читают строку, потом пишут её целиком — вторая запись затирает первую.
 *
 * Держатель может ждать Битрикс минутами (лимитер фоновых вызовов), поэтому
 * замок продлевается, пока его держат (heartbeat), а перед каждой записью
 * писатель проверяет, что замок всё ещё его ({@link KpiListRowLease.isHeld}):
 * TTL только страхует от умершего процесса.
 */
export const KPI_LIST_ROW_LOCK = {
    keyPrefix: 'kpi-list-row:lock',
    /** Замок сам снимется, если держатель умер. */
    ttlMs: 60_000,
    /** Продление, пока держат: с запасом в несколько пропусков. */
    renewMs: 15_000,
    /** Сколько ждать занятый замок, прежде чем отказаться (правка признаков). */
    waitMs: 10_000,
    pollMs: 250,
} as const;

/** Продлить свой замок: ключ наш — новый TTL, иначе 0. */
export const KPI_LIST_ROW_LOCK_RENEW_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('pexpire', KEYS[1], ARGV[2]) else return 0 end";

/** Снять только свой замок. */
export const KPI_LIST_ROW_LOCK_RELEASE_SCRIPT =
    "if redis.call('get', KEYS[1]) == ARGV[1] then return redis.call('del', KEYS[1]) else return 0 end";

/**
 * Ответ продления: замок наш (held), токена нет — истёк или перехвачен
 * (lost, окончательно), Redis не ответил (unknown — состояние не известно).
 */
const RENEW_STATE = {
    held: 'held',
    lost: 'lost',
    unknown: 'unknown',
} as const;
type RenewState = (typeof RENEW_STATE)[keyof typeof RENEW_STATE];

/** Строка списка: инфоблок и элемент. */
export interface KpiListRowRef {
    readonly iblockId: number | string;
    readonly elementId: number;
}

/** Занятые замки; `release` снимает только свои. */
export interface KpiListRowLease {
    /**
     * Замки всё ещё наши (проверка с продлением, Lua-сравнение токена).
     * false — замок истёк или его перехватили: писать строку нельзя.
     */
    isHeld(): Promise<boolean>;
    release(): Promise<void>;
}

/** Redis недоступен — пишем без замка (держать нечего). */
const NO_LOCK: KpiListRowLease = {
    isHeld: () => Promise.resolve(true),
    release: () => Promise.resolve(),
};

const sleep = (ms: number): Promise<void> =>
    new Promise(resolve => setTimeout(resolve, ms));

/**
 * Ключ замка строки — один у всех держателей: домен в одной форме
 * (без пробелов, строчными), инфоблок и элемент.
 */
export function kpiListRowLockKey(domain: string, row: KpiListRowRef): string {
    const normalized = domain.trim().toLowerCase();
    return `${KPI_LIST_ROW_LOCK.keyPrefix}:${normalized}:${row.iblockId}:${row.elementId}`;
}

/**
 * Redis-замки строк по домену и элементу (`SET NX PX`). Несколько строк
 * берутся по порядку ключей — встречного ожидания двух писателей нет.
 * Redis недоступен при взятии — работаем без замка (предупреждение в
 * журнал): запись человека важнее страховки. Без bitrix-состояния.
 */
@Injectable()
export class KpiListRowLock {
    private readonly logger = new Logger(KpiListRowLock.name);

    constructor(private readonly redis: RedisService) {}

    /**
     * Занять замки всех строк; null — какую-то строку держат дольше
     * `waitMs` (занятые к этому моменту снимаются).
     */
    async acquire(
        domain: string,
        rows: readonly KpiListRowRef[],
        waitMs: number = KPI_LIST_ROW_LOCK.waitMs,
    ): Promise<KpiListRowLease | null> {
        const keys = [
            ...new Set(rows.map(row => kpiListRowLockKey(domain, row))),
        ].sort();
        const token = randomUUID();
        const taken: string[] = [];
        try {
            for (const key of keys) {
                if (!(await this.take(key, token, waitMs))) {
                    await this.releaseKeys(taken, token);
                    return null;
                }
                taken.push(key);
            }
        } catch (error) {
            await this.releaseKeys(taken, token);
            this.logger.warn(
                `[${domain}] замок строк списка недоступен — пишем без него ` +
                    `(${(error as Error).message})`,
            );
            return NO_LOCK;
        }
        return this.leaseOf(taken, token);
    }

    /**
     * Аренда: продление по таймеру, проверка перед записью, снятие. «Потерян»
     * — только когда Redis ответил, что токена нет (и это окончательно).
     * Сбой Redis потерей не считается: проверка перед записью спрашивает
     * Redis заново, а Redis всё ещё недоступен — замок считаем нашим (как
     * при взятии без Redis) с предупреждением.
     */
    private leaseOf(keys: string[], token: string): KpiListRowLease {
        let lost = false;
        const timer = setInterval(() => {
            void this.renewAll(keys, token).then(state => {
                if (state === RENEW_STATE.lost) lost = true;
            });
        }, KPI_LIST_ROW_LOCK.renewMs);
        timer.unref?.();
        return {
            isHeld: async () => {
                if (lost) return false;
                const state = await this.renewAll(keys, token);
                if (state === RENEW_STATE.lost) lost = true;
                if (state === RENEW_STATE.unknown) {
                    this.logger.warn(
                        'замок строк не проверен (Redis недоступен) — пишем ' +
                            'как под замком',
                    );
                }
                return !lost;
            },
            release: async () => {
                clearInterval(timer);
                await this.releaseKeys(keys, token);
            },
        };
    }

    private async take(
        key: string,
        token: string,
        waitMs: number,
    ): Promise<boolean> {
        const deadline = Date.now() + waitMs;
        for (;;) {
            const stored = await this.redis
                .getClient()
                .set(key, token, 'PX', KPI_LIST_ROW_LOCK.ttlMs, 'NX');
            if (stored !== null) return true;
            if (Date.now() >= deadline) return false;
            await sleep(KPI_LIST_ROW_LOCK.pollMs);
        }
    }

    /**
     * Продлить все свои ключи (по одному: ключи разных строк в кластере
     * могут жить в разных слотах). Хоть один не наш — lost; Redis не
     * ответил — unknown (не «потерян»: токен никто, кроме нас, не пишет).
     */
    private async renewAll(keys: string[], token: string): Promise<RenewState> {
        try {
            for (const key of keys) {
                const renewed = await this.redis
                    .getClient()
                    .eval(
                        KPI_LIST_ROW_LOCK_RENEW_SCRIPT,
                        1,
                        key,
                        token,
                        String(KPI_LIST_ROW_LOCK.ttlMs),
                    );
                if (Number(renewed) !== 1) return RENEW_STATE.lost;
            }
            return RENEW_STATE.held;
        } catch (error) {
            this.logger.warn(
                `замок строк не продлён: ${(error as Error).message}`,
            );
            return RENEW_STATE.unknown;
        }
    }

    private async releaseKeys(keys: string[], token: string): Promise<void> {
        for (const key of keys) {
            try {
                await this.redis
                    .getClient()
                    .eval(KPI_LIST_ROW_LOCK_RELEASE_SCRIPT, 1, key, token);
            } catch (error) {
                // Не смертельно: замок снимется сам по TTL.
                this.logger.warn(
                    `замок ${key} не снят: ${(error as Error).message}`,
                );
            }
        }
    }
}
