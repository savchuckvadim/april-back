import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PozvonNoticeItem } from '../lib/pozvon-notice';
import { PozvonOptions, PozvonStageTarget } from '../lib/pozvon-options';
import { PozvonPlan, PozvonPlanItem } from '../lib/pozvon-plan';
import { PozvonSmartSpec } from '../lib/pozvon-tail-smarts';
import { emptyTails, PozvonTails } from '../lib/pozvon-tails';
import { PozvonCompanyWriter } from './pozvon-company.writer';
import { PozvonDuplicateWriter } from './pozvon-duplicate.writer';
import { PozvonRestartWriter } from './pozvon-restart.writer';
import { PozvonSendWriter } from './pozvon-send.writer';
import { PozvonTailsCloser } from './pozvon-tails.closer';

/** Кто и когда пишет: бот-ответственный и отметка времени следа. */
export interface PozvonWriteContext {
    botUserId: number;
    now: string;
}

/** Итог записи по разбору. */
export interface PozvonWriteResult {
    /**
     * По ключу клиента: true — записан, false — запись упала; пропущенные —
     * true, их не трогали. По нему стирается метка «поставлен в очередь».
     */
    ok: Map<string, boolean>;
    /** Что сделано по каждому тронутому клиенту — для ленты и уведомлений. */
    notices: PozvonNoticeItem[];
}

/**
 * Запись по разбору прозвона — ВТОРОЙ шаг прогона: хвосты клиента, затем
 * отправки и перезапуски (дубли в «Дубль», круг стадий, компания на бота).
 *
 * Хвосты — первыми: робот стартует на входе в стадию, и к этому моменту у
 * клиента не должно остаться живых задач и сделок менеджеров.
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
        private readonly smarts: readonly PozvonSmartSpec[],
    ) {}

    async write(
        options: PozvonOptions,
        plan: PozvonPlan,
        context: PozvonWriteContext,
        tails: ReadonlyMap<string, PozvonTails>,
    ): Promise<PozvonWriteResult> {
        const ok = new Map<string, boolean>(
            plan.items.map(item => [item.key, true]),
        );
        const stage = options.stage;
        if (!stage) return { ok, notices: [] };

        const sendItems = plan.items.filter(item => item.action === 'send');
        const { restartStage } = options;
        const restartItems = this.restartItems(plan, restartStage);
        const closed = await this.closeTails(
            [...sendItems, ...restartItems],
            tails,
        );
        const notices = await this.send(sendItems, stage, context, closed);
        if (restartStage) {
            notices.push(
                ...(await this.restart(
                    restartItems,
                    stage,
                    restartStage,
                    context,
                    closed,
                )),
            );
        }
        for (const notice of notices) ok.set(notice.key, notice.dealId > 0);
        return { ok, notices };
    }

    /** Кого перезапускать; промежуточной стадии нет — никого, с тревогой. */
    private restartItems(
        plan: PozvonPlan,
        restartStage: PozvonStageTarget | null,
    ): PozvonPlanItem[] {
        const items = plan.items.filter(
            item => item.action === 'restart' && item.baseDeal,
        );
        if (!items.length || restartStage) return items;
        // Настройки нет — перезапуск невозможен, досылка тоже не поможет.
        this.logger.error(
            `[pozvon] ${this.domain}: перезапуск ${items.length} клиентов пропущен — не задана ` +
                'промежуточная стадия («Прозвон: промежуточная стадия для перезапуска»)',
            { telegram: true, domain: this.domain },
        );
        return [];
    }

    private async closeTails(
        items: readonly PozvonPlanItem[],
        tails: ReadonlyMap<string, PozvonTails>,
    ): Promise<Map<string, PozvonTails>> {
        const wanted = new Map<string, PozvonTails>();
        for (const { key } of items) {
            const found = tails.get(key);
            if (found) wanted.set(key, found);
        }
        return new PozvonTailsCloser(
            this.bitrix,
            this.portal,
            this.domain,
            this.smarts,
        ).close(wanted);
    }

    private async send(
        items: readonly PozvonPlanItem[],
        stage: PozvonStageTarget,
        context: PozvonWriteContext,
        closed: ReadonlyMap<string, PozvonTails>,
    ): Promise<PozvonNoticeItem[]> {
        if (!items.length) return [];
        const outcomes = await new PozvonSendWriter(
            this.bitrix,
            this.portal,
            this.domain,
        ).send(items, stage, context.botUserId, context.now);
        const outcomeOf = new Map(outcomes.map(entry => [entry.key, entry]));
        return items.map(item => {
            const outcome = outcomeOf.get(item.key);
            return noticeOf(
                item,
                'send',
                outcome?.dealId ?? 0,
                new Set(outcome?.closed ?? []),
                closed,
            );
        });
    }

    /** Перезапуск: дубли в «Дубль», круг стадий, компания на бота. */
    private async restart(
        items: readonly PozvonPlanItem[],
        stage: PozvonStageTarget,
        restartStage: PozvonStageTarget,
        context: PozvonWriteContext,
        closed: ReadonlyMap<string, PozvonTails>,
    ): Promise<PozvonNoticeItem[]> {
        if (!items.length) return [];
        const duplicates = new Set(
            await new PozvonDuplicateWriter(
                this.bitrix,
                this.portal,
                this.domain,
            ).close(items.flatMap(item => item.extraDeals)),
        );
        const dealIdOf = (item: PozvonPlanItem): number =>
            Number(item.baseDeal?.dealId ?? 0);
        const result = await new PozvonRestartWriter(
            this.bitrix,
            this.portal,
            this.domain,
        ).restart(items.map(dealIdOf), stage, restartStage, context);
        const restarted = new Set(result.restarted);
        await new PozvonCompanyWriter(
            this.bitrix,
            this.portal,
            this.domain,
        ).markAll(
            items
                .filter(item => restarted.has(dealIdOf(item)))
                .map(item => item.companyId),
            context.botUserId,
            context.now,
        );
        return items.map(item =>
            noticeOf(
                item,
                'restart',
                restarted.has(dealIdOf(item)) ? dealIdOf(item) : 0,
                duplicates,
                closed,
            ),
        );
    }
}

const noticeOf = (
    item: PozvonPlanItem,
    action: PozvonNoticeItem['action'],
    dealId: number,
    duplicateIds: ReadonlySet<number>,
    closed: ReadonlyMap<string, PozvonTails>,
): PozvonNoticeItem => ({
    key: item.key,
    companyId: item.companyId,
    action,
    dealId,
    baseDeal: item.baseDeal,
    duplicates: item.extraDeals.filter(deal => duplicateIds.has(deal.dealId)),
    closed: closed.get(item.key) ?? emptyTails(),
});
