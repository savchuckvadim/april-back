import { Logger } from '@nestjs/common';
import type { Job, Queue } from 'bull';
import { withRedisTimeout } from '@lib/core/redis/redis-timeout';
import type { RedisLockClient } from '@lib/core/redis/redis-lock';

/**
 * Вернуть взятую, но не начатую задачу в начало очереди: снять её блокировку
 * (только свою), убрать из active и поставить в wait первой. Без этого она
 * ждала бы проверки зависших задач до минуты и потеряла бы своё место.
 */
export const GIVE_BACK_JOB_SCRIPT =
    "if redis.call('get', KEYS[1]) ~= ARGV[1] then return 0 end " +
    "redis.call('del', KEYS[1]) redis.call('srem', KEYS[4], ARGV[2]) " +
    "if redis.call('lrem', KEYS[2], 1, ARGV[2]) == 0 then return 0 end " +
    "redis.call('rpush', KEYS[3], ARGV[2]) return 1";

/**
 * Вернуть в очередь задачи, оставшиеся в active после прежнего владельца.
 * Ответ — {ещё выполняются, возвращены, оставлены Bull}; false — ключ
 * владельца уже не наш, не тронуто ничего.
 *
 * Всё или ничего: пока хоть одна задача под живой блокировкой, остальные
 * стоят на месте — иначе они обогнали бы её. В active новые слева, поэтому
 * возвращаем слева направо: самая старая встаёт в очереди первой.
 *
 * Счётчик прерываний и его предел — те же, что у проверки зависших задач Bull
 * (moveStalledJobsToWait). Без него задача, роняющая процесс, роняла бы все
 * серверы по кругу. Исчерпавшую предел оставляем в active: Bull сам отметит
 * её упавшей.
 */
export const RECLAIM_JOBS_SCRIPT = `
if redis.call('get', KEYS[1]) ~= ARGV[1] then return false end
local active = redis.call('lrange', KEYS[2], 0, -1)
local locked = 0
for _, id in ipairs(active) do
  locked = locked + redis.call('exists', ARGV[2] .. id .. ':lock')
end
if locked > 0 then return {locked, 0, 0} end
local returned = 0
for _, id in ipairs(active) do
  local stalls = redis.call('hincrby', ARGV[2] .. id, 'stalledCounter', 1)
  if stalls <= tonumber(ARGV[3]) then
    redis.call('lrem', KEYS[2], 1, id)
    redis.call('srem', KEYS[4], id)
    redis.call('rpush', KEYS[3], id)
    returned = returned + 1
  end
end
return {0, returned, #active - returned}`;

/** Что нашлось в active после прежнего владельца. */
export interface ReclaimedJobs {
    /** Ещё выполняются. Больше нуля — остальные не тронуты. */
    readonly locked: number;
    /** Возвращены в начало очереди в прежнем порядке. */
    readonly returned: number;
    /** Прерваны слишком много раз: их отметит упавшими проверка Bull. */
    readonly exhausted: number;
}

type MaybeJob = Job | null | undefined;

/** Выполнить задачу; ответ — следующая, если Bull взял её заодно. */
type ProcessJob = (job: MaybeJob, notFetch?: boolean) => Promise<MaybeJob>;

/**
 * Номер нынешнего владения очередью: растёт с каждым новым. null — брать
 * задачи нельзя.
 */
export type CurrentTerm = () => number | null;

/**
 * Поля очереди Bull, которых нет в его типах (сверено с bull 4.16.5,
 * lib/queue.js). Всё закрытое собрано здесь: обновили Bull — сверить этот
 * файл, поведение проверяет strict-queue-worker.spec.ts.
 */
interface BullInternals {
    /** Обработчики по именам задач; пусто — очередь здесь только пополняют. */
    readonly handlers: Readonly<Record<string, unknown>>;
    /** Соединение, на котором воркер ждёт задачи. Геттер СОЗДАЁТ его. */
    readonly bclient: { readonly status: string };
    /** Создано ли bclient: проверять до обращения к нему. */
    readonly bclientInitialized?: boolean;
    /** Чьим именем заблокированы взятые задачи. */
    readonly token: string;
    /** Настройки с подставленными значениями по умолчанию. */
    readonly settings: { readonly maxStalledCount: number };
    /** Через него проходит каждая взятая задача, перед обработчиком. */
    processJob: ProcessJob;
}

/** Воркер одной очереди Bull глазами владельца: открыть, закрыть, проверить. */
export class StrictQueueWorker {
    private readonly logger = new Logger(StrictQueueWorker.name);
    private readonly internals: BullInternals;

    constructor(
        private readonly queue: Queue,
        private readonly commandTimeoutMs: number,
    ) {
        this.internals = queue as unknown as BullInternals;
    }

    get name(): string {
        return this.queue.name;
    }

    get redis(): RedisLockClient {
        return this.queue.client;
    }

    /** Разбирает ли этот процесс очередь: QueueModule заводит все очереди везде. */
    hasProcessor(): boolean {
        return Object.keys(this.internals.handlers).length > 0;
    }

    /**
     * Живо ли соединение, на котором воркер ждёт задачи. Закрытое насовсем
     * открывает заново: сам ioredis его уже не поднимет.
     */
    ensureConnected(): boolean {
        const status = this.connectionStatus();
        if (status === 'end') this.reopenConnection();
        return status === 'ready';
    }

    /** Не брать новых задач; промис ждёт текущую. Флаг ставится сразу. */
    pause(): Promise<void> {
        return this.queue.pause(true);
    }

    /**
     * Закрыть очередь до старта воркера. Redis здесь не нужен: пока
     * обработчиков нет, локальная пауза — только флаг (queue.js, pause).
     */
    async closeBeforeStart(currentTerm: CurrentTerm): Promise<void> {
        this.guardJobs(currentTerm);
        await this.queue.pause(true, true);
    }

    async resume(): Promise<void> {
        await this.queue.resume(true);
    }

    /**
     * Вернуть в очередь задачи прежнего владельца (RECLAIM_JOBS_SCRIPT).
     * null — Redis не ответил или ключ владельца уже не наш.
     */
    async reclaimJobs(
        ownerKey: string,
        ownerToken: string,
    ): Promise<ReclaimedJobs | null> {
        const answer = await withRedisTimeout<unknown>(
            this.queue.client.eval(
                RECLAIM_JOBS_SCRIPT,
                4,
                ownerKey,
                this.queue.toKey('active'),
                this.queue.toKey('wait'),
                this.queue.toKey('stalled'),
                ownerToken,
                this.queue.toKey(''),
                this.internals.settings.maxStalledCount,
            ),
            this.commandTimeoutMs,
            null,
        );
        if (!Array.isArray(answer)) return null;
        const [locked, returned, exhausted] = answer.map(Number);
        return { locked, returned, exhausted };
    }

    /**
     * Поднять соединения заново. Сервер с главным Redis исчез без закрытия
     * соединений — ioredis считает их живыми, и команды висят, пока не
     * сдастся TCP (до четверти часа). Звать только на закрытой очереди.
     * Соединение, которое ioredis уже поднимает сам, не трогаем: обрыв
     * посреди старта воркера оставил бы его без цикла разбора.
     */
    reconnect(): void {
        const { client } = this.queue;
        if (client.status === 'ready') client.disconnect(true);
        if (this.connectionStatus() === 'ready') this.reopenConnection();
    }

    /** Повторная пауза закрытой очереди только переподключает воркер. */
    private reopenConnection(): void {
        this.queue.pause(true, true).catch(() => undefined);
    }

    private connectionStatus(): string | null {
        return this.internals.bclientInitialized
            ? this.internals.bclient.status
            : null;
    }

    /**
     * Последняя проверка перед обработчиком. Одной паузы мало: Bull смотрит
     * на неё до запроса задачи, а ответ может прийти уже после. Такая задача
     * запустилась бы у бывшего владельца. А следующую задачу, взятую заодно с
     * ответом о прошлой, Bull придержал бы до снятия паузы — и выполнил через
     * часы, когда другой сервер её давно сделал.
     */
    private guardJobs(currentTerm: CurrentTerm): void {
        const run = this.internals.processJob;
        /** В какое владение взята задача, ждущая своего круга. */
        const takenIn = new WeakMap<Job, number>();
        this.internals.processJob = async (job, notFetch) => {
            if (!job) return run(job, notFetch);
            const term = currentTerm();
            if (term === null || (takenIn.get(job) ?? term) !== term) {
                return this.giveBack(job);
            }
            const next = await run(job, notFetch);
            if (!next) return next;
            const nextTerm = currentTerm();
            if (nextTerm === null) return this.giveBack(next);
            takenIn.set(next, nextTerm);
            return next;
        };
    }

    private async giveBack(job: Job): Promise<null> {
        const id = String(job.id);
        const returned = await withRedisTimeout<unknown>(
            this.queue.client.eval(
                GIVE_BACK_JOB_SCRIPT,
                4,
                `${this.queue.toKey(id)}:lock`,
                this.queue.toKey('active'),
                this.queue.toKey('wait'),
                this.queue.toKey('stalled'),
                this.internals.token,
                id,
            ),
            this.commandTimeoutMs,
            0,
        );
        this.logger.warn(
            `очередь ${this.name}: задача ${id} взята без владения очередью — не запущена, ` +
                (Number(returned) === 1
                    ? 'возвращена в начало очереди'
                    : 'её вернёт проверка зависших задач или уже взял другой сервер'),
        );
        return null;
    }
}
