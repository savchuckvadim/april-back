import type { Logger } from '@nestjs/common';
import type { KpiDigestReportDto } from '../dto/digest-response.dto';

/** Промежуточный ответ готов: записать конверт и отправить клиенту. */
export type DigestPartialPublisher = (
    report: KpiDigestReportDto,
) => Promise<void>;

/**
 * Успело ли обещание за `ms`. Сбой — тоже «успело»: ошибку получит тот, кто
 * дождётся самого обещания. Таймер снимается сразу, как только оно готово.
 */
export function settledWithin(
    promise: Promise<unknown>,
    ms: number,
): Promise<boolean> {
    return new Promise(resolve => {
        const timer = setTimeout(() => resolve(false), ms);
        const settled = () => {
            clearTimeout(timer);
            resolve(true);
        };
        promise.then(settled, settled);
    });
}

/**
 * Дайджест по частям (контракт 18.12.2026): следующая часть начинает
 * считаться сразу; не успела за окно (`graceMs`) — пока она идёт, клиент
 * получает промежуточный ответ из уже готового. Успела (взята из готовой
 * копии или базы) — промежуточного нет: всё быстрое — сразу итог.
 *
 * К Битриксу ничего параллельного: промежуточный ответ — только запись
 * конверта и WS. Порядок записей строгий: промежуточный дописывается раньше,
 * чем вызывающий получит следующую часть, — итог не окажется под ним.
 * Публикация fail-open: сбой записи промежуточного не роняет расчёт итога.
 * Нет публикатора (клиент без `progressive`) — части просто идут подряд.
 * Не Injectable: живёт одну генерацию.
 */
export class DigestProgress {
    private readonly startedAt = Date.now();
    private readonly sent: number[] = [];

    constructor(
        private readonly publish: DigestPartialPublisher | null,
        private readonly graceMs: number,
        private readonly logger: Pick<Logger, 'warn'>,
        private readonly label: string,
    ) {}

    /** Когда ушли промежуточные ответы, мс от начала генерации (журнал). */
    get sentAtMs(): readonly number[] {
        return this.sent;
    }

    /**
     * Следующая часть `run`; `snapshot` — ответ из уже готового (собирается,
     * только если часть не успела за окно).
     */
    async stage<T>(
        snapshot: () => KpiDigestReportDto,
        run: () => Promise<T>,
    ): Promise<T> {
        const running = run();
        if (!this.publish) return running;
        if (await settledWithin(running, this.graceMs)) return running;
        await this.send(this.publish, snapshot);
        return running;
    }

    private async send(
        publish: DigestPartialPublisher,
        snapshot: () => KpiDigestReportDto,
    ): Promise<void> {
        try {
            await publish(snapshot());
            this.sent.push(Date.now() - this.startedAt);
        } catch (error) {
            const message =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `${this.label}: промежуточный ответ не отправлен — ${message}`,
            );
        }
    }
}
