import { Logger } from '@nestjs/common';
import {
    REDIS_LOCK_RELEASE_SCRIPT,
    REDIS_LOCK_RENEW_OR_RESTORE_SCRIPT,
    REDIS_LOCK_RENEW_SCRIPT,
} from '@lib/core/redis/redis-lock';
import { withRedisTimeout } from '@lib/core/redis/redis-timeout';
import {
    getOrCreateGauge,
    quietly,
} from '@lib/metrics/registry/metric-registry.util';
import { QUEUE_METRIC } from '../metrics/queue-metrics.const';
import { StrictQueueTakeover } from './strict-queue-takeover';
import { StrictQueueWorker } from './strict-queue-worker';
import {
    STRICT_QUEUE_RECONNECT_AFTER,
    strictQueueOwnerKey,
    StrictQueueTimings,
} from './strict-queues.const';

/** Ответ Redis о ключе владельца. */
const ANSWER = {
    /** Ключ наш, срок обновлён */
    OURS: 'ours',
    /** Ключ у другого процесса или пропал */
    NOT_OURS: 'not-ours',
    /** Redis не ответил или ответил ошибкой: чей ключ — неизвестно */
    SILENT: 'silent',
} as const;

type Answer = (typeof ANSWER)[keyof typeof ANSWER];

/**
 * Владение одной строгой очередью: ключ в Redis с коротким сроком, который
 * владелец продлевает. Процесс умер — ключ истекает, очередь берёт другой.
 *
 * `holdRedisLock` не подходит: он перестаёт продлевать замок через полчаса,
 * а владение живёт сутками.
 */
export class StrictQueueLease {
    private readonly logger = new Logger(StrictQueueLease.name);
    private readonly key: string;
    private readonly takeover: StrictQueueTakeover;
    private running = false;
    /** Ключ наш. */
    private owned = false;
    /** Очередь открыта: за прежним владельцем всё разобрано. */
    private opened = false;
    /** Номер владения: растёт каждый раз, когда очередь снова наша. */
    private term = 0;
    /**
     * До какого момента можно брать задачи, если Redis больше не ответит.
     * По `performance.now()`: перевод часов сервера срок не меняет.
     */
    private validUntil = 0;
    private silentInRow = 0;
    private nextTick?: NodeJS.Timeout;
    private expiry?: NodeJS.Timeout;

    constructor(
        private readonly worker: StrictQueueWorker,
        private readonly token: string,
        private readonly timings: StrictQueueTimings,
    ) {
        this.key = strictQueueOwnerKey(worker.name);
        this.takeover = new StrictQueueTakeover(
            worker,
            this.key,
            token,
            timings.takeoverRetryMs,
        );
    }

    /** Закрыть очередь. Звать до того, как `@nestjs/bull` подключит обработчики. */
    async prepare(): Promise<void> {
        await this.worker.closeBeforeStart(() => this.currentTerm());
    }

    /**
     * Начать борьбу за очередь. Процесс без обработчика в ней не участвует:
     * QueueModule заводит все очереди в каждом приложении, и admin держал бы
     * чужую очередь, не разбирая её.
     */
    start(): void {
        if (this.running || !this.worker.hasProcessor()) return;
        this.running = true;
        this.report();
        void this.tick();
    }

    /**
     * Остановка процесса: новых задач не брать, дождаться текущей и отдать
     * очередь сразу. Не дождались — ключ не снимаем, он истечёт сам: иначе
     * другой сервер начал бы следующую задачу рядом с нашей.
     */
    async stop(): Promise<void> {
        if (!this.running) return;
        this.running = false;
        this.owned = false;
        clearTimeout(this.nextTick);
        clearTimeout(this.expiry);
        this.report();
        const idle = await withRedisTimeout(
            this.worker.pause().then(() => true),
            this.timings.shutdownWaitMs,
            false,
        );
        if (!idle) {
            this.logger.warn(
                `очередь ${this.worker.name}: задача не закончилась за ${this.timings.shutdownWaitMs / 1000} с — владение не снято, истечёт само`,
            );
            return;
        }
        await this.ask(REDIS_LOCK_RELEASE_SCRIPT);
    }

    /**
     * Срок сверяется и здесь, а не только таймером: если процесс надолго
     * занял долгий расчёт, таймер опоздает, а срок уже вышел.
     */
    private currentTerm(): number | null {
        return this.owned && this.opened && performance.now() < this.validUntil
            ? this.term
            : null;
    }

    private async tick(): Promise<void> {
        const { owned } = this;
        // Без соединения воркера очередь взяли бы, но не разбирали.
        if (!owned && !this.worker.ensureConnected()) {
            this.scheduleTick(this.retryDelay());
            return;
        }
        // Срок считаем от отправки: в Redis он начнётся не раньше.
        const sentAt = performance.now();
        // Взять очередь — то же, что SET NX PX, но скрипт узнаёт свой ключ:
        // ответ на прошлую попытку мог потеряться, и SET NX ждал бы, пока
        // истечёт собственный ключ.
        const answer = await this.ask(
            owned
                ? REDIS_LOCK_RENEW_SCRIPT
                : REDIS_LOCK_RENEW_OR_RESTORE_SCRIPT,
        );
        if (!this.running) return;
        if (answer === ANSWER.OURS) {
            this.keepUntil(
                sentAt + this.timings.ttlMs - this.timings.safetyMarginMs,
            );
        } else if (answer === ANSWER.NOT_OURS) {
            this.lose('ключ в Redis уже не наш');
        }
        this.countSilence(answer);
        this.scheduleTick(
            answer === ANSWER.OURS
                ? this.timings.renewEveryMs
                : this.retryDelay(),
        );
    }

    private scheduleTick(delayMs: number): void {
        this.nextTick = setTimeout(() => void this.tick(), delayMs);
        this.nextTick.unref();
    }

    private retryDelay(): number {
        const { retryEveryMs, retryJitterMs } = this.timings;
        return retryEveryMs + Math.random() * retryJitterMs;
    }

    /** Скрипт над ключом владельца, ответ — не дольше `commandTimeoutMs`. */
    private ask(script: string): Promise<Answer> {
        const { ttlMs, commandTimeoutMs } = this.timings;
        const request = Promise.resolve()
            .then(() =>
                this.worker.redis.eval(
                    script,
                    1,
                    this.key,
                    this.token,
                    String(ttlMs),
                ),
            )
            .then(done => (Number(done) === 1 ? ANSWER.OURS : ANSWER.NOT_OURS));
        return withRedisTimeout<Answer>(
            request,
            commandTimeoutMs,
            ANSWER.SILENT,
        );
    }

    private keepUntil(validUntil: number): void {
        this.validUntil = validUntil;
        clearTimeout(this.expiry);
        this.expiry = setTimeout(
            () => this.lose('Redis не подтвердил владение до конца срока'),
            validUntil - performance.now(),
        );
        this.expiry.unref();
        if (this.owned) return;
        this.owned = true;
        this.opened = false;
        this.term++;
        this.report();
        this.logger.log(
            `очередь ${this.worker.name}: владелец — этот процесс (${this.token})`,
        );
        void this.open(this.term);
    }

    /**
     * Разобрать за прежним владельцем и открыть очередь. Ключ тем временем
     * продлевается как обычно. Владение сверяем и перед самым открытием:
     * открытая без него очередь брала бы задачи и тут же возвращала.
     */
    private async open(term: number): Promise<void> {
        const stillOurs = () => this.owned && this.term === term;
        await this.takeover.run(stillOurs);
        if (!stillOurs()) return;
        this.opened = true;
        await this.worker.resume();
    }

    /**
     * Очередь больше не наша. Текущую задачу не обрываем и не ждём: цикл
     * должен сразу вернуться к попыткам взять очередь.
     */
    private lose(reason: string): void {
        if (!this.owned) return;
        this.owned = false;
        clearTimeout(this.expiry);
        this.report();
        this.logger.warn(
            `очередь ${this.worker.name}: владение потеряно — ${reason}; новых задач этот процесс не берёт`,
        );
        // Флаг паузы уже стоит; ошибка — это не поднявшееся соединение.
        this.worker.pause().catch(() => undefined);
    }

    private countSilence(answer: Answer): void {
        this.silentInRow = answer === ANSWER.SILENT ? this.silentInRow + 1 : 0;
        if (this.silentInRow === 1 && this.owned) {
            this.logger.warn(
                `очередь ${this.worker.name}: владение не продлено, Redis не ответил — повторю`,
            );
        }
        if (this.silentInRow >= STRICT_QUEUE_RECONNECT_AFTER && !this.owned) {
            this.silentInRow = 0;
            this.worker.reconnect();
        }
    }

    /** Метрика «этот процесс владеет очередью» — для графика и тревоги. */
    private report(): void {
        quietly(() =>
            getOrCreateGauge({
                name: QUEUE_METRIC.strictOwner,
                help: 'Разбирает ли этот процесс строгую очередь: 1 — да, 0 — нет',
                labelNames: ['queue'],
            }).set({ queue: this.worker.name }, this.owned ? 1 : 0),
        );
    }
}
