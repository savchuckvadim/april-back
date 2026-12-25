import { randomUUID } from 'crypto';
import { Injectable, Logger } from '@nestjs/common';
import {
    BitrixCallContext,
    goesAheadOfBackground,
} from '../context/bitrix-call-context';
import {
    BITRIX_LANE_PASS_REASON,
    countLanePassed,
    observeLaneReleased,
    observeLaneTaken,
    observeLaneWait,
} from '../metrics/bitrix-lane-metrics';
import {
    BITRIX_LANE_MAX_WAIT_MS,
    BITRIX_LANE_POLL_JITTER_MS,
    BITRIX_LANE_POLL_MS,
    bitrixLaneLeaseMs,
} from './bitrix-portal-lane.config';
import { BITRIX_LANE_TAKE, BitrixLaneStore } from './bitrix-lane.store';

/** Пропуск к порталу: release — в finally запроса, ДО паузы и повтора. */
export interface BitrixLanePass {
    release(): Promise<void>;
}

export interface BitrixLaneEnterInput {
    domain: string;
    context: BitrixCallContext;
    /** Таймаут попытки: от него срок аренды. */
    timeoutMs: number;
}

/** Пропуск без места: запрос идёт без очереди, снимать нечего. */
const NO_LANE_PASS: BitrixLanePass = { release: () => Promise.resolve() };

/**
 * Место фона на портале (план 22.12.2026, шаг 8). Решение — какой это
 * вызов и включено ли на портале — принимает ядро
 * (`usesBitrixPortalLane`); сюда приходят только тяжёлые вызовы портала с
 * включённой очередью.
 *
 *  - человек ждёт (`isAwaitedByPerson`: класс interactive или фон с
 *    `awaitedByPerson` — отчёт, звонки, дайджест по кнопке) — идёт сразу,
 *    мест не берёт и других людей не ждёт, но отмечается «в полёте у
 *    портала»: пока он летит, фон новые тяжёлые запросы не начинает;
 *  - действие менеджера (`managerAction`: отчёт «Звонков», кнопки и хуки
 *    бизнес-процессов) — так же, хотя у экрана его не ждут;
 *  - фон, которого никто не ждёт, ждёт своей очереди (FIFO), отсутствия
 *    человека в полёте и свободного места; место — аренда с токеном. Ждёт
 *    не дольше {@link BITRIX_LANE_MAX_WAIT_MS}, потом идёт без места с
 *    предупреждением: непрерывный поток людей не морит фон голодом. Стал
 *    нужен человеку, пока ждал (отчёт присоединился к идущей дочитке), —
 *    выходит из очереди и идёт как человек;
 *  - Redis недоступен — без очереди, как ограничитель.
 *
 * Состояния Битрикса здесь нет — только Redis; экземпляр общий на процесс.
 */
@Injectable()
export class BitrixPortalLaneService {
    private readonly logger = new Logger(BitrixPortalLaneService.name);

    constructor(private readonly store: BitrixLaneStore) {}

    enter(input: BitrixLaneEnterInput): Promise<BitrixLanePass> {
        return goesAheadOfBackground(input.context)
            ? this.markPerson(input)
            : this.waitForSlot(input);
    }

    private async markPerson({
        domain,
        timeoutMs,
    }: BitrixLaneEnterInput): Promise<BitrixLanePass> {
        const token = randomUUID();
        try {
            await this.store.markInteractive({
                domain,
                token,
                nowMs: Date.now(),
                leaseMs: bitrixLaneLeaseMs(timeoutMs),
            });
        } catch (error) {
            this.redisFailed(domain, error);
            return NO_LANE_PASS;
        }
        return this.oncePass(() => this.store.unmarkInteractive(domain, token));
    }

    private async waitForSlot(
        input: BitrixLaneEnterInput,
    ): Promise<BitrixLanePass> {
        const { domain, context, timeoutMs } = input;
        const token = randomUUID();
        const leaseMs = bitrixLaneLeaseMs(timeoutMs);
        const startedAt = Date.now();

        for (;;) {
            let taken: boolean;
            try {
                const result = await this.store.takeSlot({
                    domain,
                    token,
                    nowMs: Date.now(),
                    leaseMs,
                });
                taken = result === BITRIX_LANE_TAKE.taken;
            } catch (error) {
                // Ждущий в очереди вычеркнется сам, когда перестанет опрашивать.
                this.redisFailed(domain, error);
                observeLaneWait(domain, Date.now() - startedAt);
                countLanePassed(
                    domain,
                    BITRIX_LANE_PASS_REASON.redisUnavailable,
                );
                return NO_LANE_PASS;
            }

            const waitedMs = Date.now() - startedAt;
            if (taken) {
                observeLaneWait(domain, waitedMs);
                return this.slotPass(domain, token);
            }

            const remainingMs = BITRIX_LANE_MAX_WAIT_MS - waitedMs;
            if (remainingMs <= 0) {
                return this.passWithoutSlot(domain, context, token, waitedMs);
            }
            await this.sleep(Math.min(this.pollMs(), remainingMs));
            // Контекст — один объект на всю работу: его могли пометить
            // «ждёт человек», пока мы стояли в очереди.
            if (goesAheadOfBackground(context)) {
                return this.becomePerson(input, token, startedAt);
            }
        }
    }

    /** Работу стал ждать человек: из очереди выходим, идём как человек. */
    private async becomePerson(
        input: BitrixLaneEnterInput,
        token: string,
        startedAt: number,
    ): Promise<BitrixLanePass> {
        observeLaneWait(input.domain, Date.now() - startedAt);
        await this.store.leaveQueue(input.domain, token).catch(() => undefined);
        return this.markPerson(input);
    }

    /** Предел ожидания вышел: идём без места, из очереди выходим. */
    private async passWithoutSlot(
        domain: string,
        context: BitrixCallContext,
        token: string,
        waitedMs: number,
    ): Promise<BitrixLanePass> {
        observeLaneWait(domain, waitedMs);
        countLanePassed(domain, BITRIX_LANE_PASS_REASON.waitLimit);
        this.logger.warn(
            `[${domain}] фон (${context.source}) ждал место портала ` +
                `${Math.round(waitedMs / 1000)} с — идёт без места`,
        );
        await this.store.leaveQueue(domain, token).catch(() => undefined);
        return NO_LANE_PASS;
    }

    private slotPass(domain: string, token: string): BitrixLanePass {
        const takenAt = Date.now();
        observeLaneTaken(domain);
        return this.oncePass(async () => {
            observeLaneReleased(domain, Date.now() - takenAt);
            const own = await this.store.releaseSlot(domain, token);
            if (!own) {
                this.logger.warn(
                    `[${domain}] аренда места фона истекла раньше конца ` +
                        'запроса — портал мог получить два тяжёлых запроса сразу',
                );
            }
        });
    }

    /**
     * Пропуск снимается один раз; ошибка снятия (Redis) запрос не ломает —
     * аренда или отметка истечёт сама.
     */
    private oncePass(release: () => Promise<unknown>): BitrixLanePass {
        let released = false;
        return {
            release: async () => {
                if (released) return;
                released = true;
                try {
                    await release();
                } catch (error) {
                    this.logger.warn(
                        `Место фона портала не снято, истечёт само: ` +
                            `${(error as Error).message}`,
                    );
                }
            },
        };
    }

    private redisFailed(domain: string, error: unknown): void {
        this.logger.warn(
            `[${domain}] Redis ошибка в месте фона портала, без очереди: ` +
                `${(error as Error).message}`,
        );
    }

    private pollMs(): number {
        return (
            BITRIX_LANE_POLL_MS +
            Math.floor(Math.random() * BITRIX_LANE_POLL_JITTER_MS)
        );
    }

    private sleep(ms: number): Promise<void> {
        return new Promise(resolve => setTimeout(resolve, ms));
    }
}
