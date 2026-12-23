import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PozvonOptions, PozvonStageTarget } from '../lib/pozvon-options';
import { PozvonPlan, PozvonPlanItem } from '../lib/pozvon-plan';
import { PozvonCompanyWriter } from './pozvon-company.writer';
import { PozvonDuplicateWriter } from './pozvon-duplicate.writer';
import { PozvonRestartWriter } from './pozvon-restart.writer';
import { PozvonSendWriter } from './pozvon-send.writer';

/** Кто и когда пишет: бот-ответственный и отметка времени следа. */
export interface PozvonWriteContext {
    botUserId: number;
    now: string;
}

/**
 * Запись по разбору прозвона — ВТОРОЙ шаг прогона: отправки, затем
 * перезапуски (дубли в «Дубль», круг стадий, компания на бота).
 *
 * Возвращает по ключу клиента: true — записан, false — запись упала;
 * пропущенные клиенты — true, их не трогали. По этому итогу прогон решает,
 * у каких целей стирать метку «поставлен в очередь».
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonPlanWriter {
    private readonly logger = new Logger(PozvonPlanWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    async write(
        options: PozvonOptions,
        plan: PozvonPlan,
        context: PozvonWriteContext,
    ): Promise<Map<string, boolean>> {
        const ok = new Map<string, boolean>(
            plan.items.map(item => [item.key, true]),
        );
        const stage = options.stage;
        if (!stage) return ok;

        const sendItems = plan.items.filter(item => item.action === 'send');
        if (sendItems.length) {
            const outcomes = await new PozvonSendWriter(
                this.bitrix,
                this.portal,
                this.domain,
            ).send(sendItems, stage, context.botUserId, context.now);
            for (const outcome of outcomes) {
                ok.set(outcome.key, outcome.dealId > 0);
            }
        }

        const restartItems = plan.items.filter(
            item => item.action === 'restart' && item.baseDeal,
        );
        if (!restartItems.length) return ok;
        if (!options.restartStage) {
            // Настройки нет — перезапуск невозможен, досылка тоже не поможет.
            this.logger.error(
                `[pozvon] ${this.domain}: перезапуск ${restartItems.length} клиентов пропущен — не задана ` +
                    'промежуточная стадия («Прозвон: промежуточная стадия для перезапуска»)',
                { telegram: true, domain: this.domain },
            );
            return ok;
        }
        await this.restart(
            restartItems,
            stage,
            options.restartStage,
            context,
            ok,
        );
        return ok;
    }

    /** Перезапуск: дубли в «Дубль», круг стадий, компания на бота. */
    private async restart(
        items: readonly PozvonPlanItem[],
        stage: PozvonStageTarget,
        restartStage: PozvonStageTarget,
        context: PozvonWriteContext,
        ok: Map<string, boolean>,
    ): Promise<void> {
        const duplicates = new PozvonDuplicateWriter(
            this.bitrix,
            this.portal,
            this.domain,
        );
        for (const item of items) await duplicates.close(item.extraDeals);

        const result = await new PozvonRestartWriter(
            this.bitrix,
            this.portal,
            this.domain,
        ).restart(
            items.map(item => Number(item.baseDeal?.dealId)),
            stage,
            restartStage,
            context,
        );
        const restarted = new Set(result.restarted);
        const companies = new PozvonCompanyWriter(
            this.bitrix,
            this.portal,
            this.domain,
        );
        for (const item of items) {
            const done = restarted.has(Number(item.baseDeal?.dealId));
            ok.set(item.key, done);
            if (done) {
                await companies.mark(
                    item.companyId,
                    context.botUserId,
                    context.now,
                );
            }
        }
    }
}
