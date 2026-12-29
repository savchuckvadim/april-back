import { Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import { IBXDeal } from '@/modules/bitrix';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { positiveId } from '../../event-report/services/deal/deal-notice.util';
import { TMC_DEAL_LINK_FIELD } from '../../event-report/services/deal/tmc-deal-link-fields.const';
import {
    TMC_REQUEST_OUTCOME,
    TmcRequestOutcome,
    tmcRequestStageId,
} from '../../event-report/services/deal/tmc-request-outcome';
import { TmcWatchRun } from './tmc-watch.types';

/** Сделки ТМЦ старше двух месяцев — история, их разбирают руками. */
const CREATED_WITHIN_DAYS = 60;
/** Отчёту даём время самому довести сделку ТМЦ. */
const GRACE_MINUTES = 60;

type DealRow = Partial<IBXDeal> & Record<string, unknown>;

/**
 * Сделки ТМЦ, застрявшие в «Презентация назначена», хотя презентация у
 * менеджера ОП уже закончилась: отчёт прошёл мимо них (упал или сделан
 * руками в карточке). Проведена — «Презентация проведена», сорвана —
 * «Презентация не состоялась».
 *
 * Сорванная сделка презентации бывает и у переноса на новую, поэтому при
 * открытой презентации у компании сделку ТМЦ не трогаем.
 *
 * Не @Injectable — bitrix привязан к домену (правило CLAUDE.md).
 */
export class TmcLaggingDealService {
    private readonly logger = new Logger(TmcLaggingDealService.name);

    constructor(private readonly run: TmcWatchRun) {}

    /** Сколько сделок догнали (в холостом ходе — догнали бы). */
    async catchUp(): Promise<number> {
        const { bitrix, portal, domain, options, now } = this.run;
        const tmc = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.tmc_base,
        );
        const planned = tmc
            ? tmcRequestStageId(tmc, TMC_REQUEST_OUTCOME.planned)
            : null;
        if (!tmc || !planned) return 0;

        const deals = (await bitrix.deal.all(
            {
                CATEGORY_ID: tmc.bitrixId,
                STAGE_ID: `C${tmc.bitrixId}:${planned}`,
                '>=DATE_CREATE': dayjs(now)
                    .subtract(CREATED_WITHIN_DAYS, 'day')
                    .toISOString(),
            } as never,
            ['ID', 'COMPANY_ID', TMC_DEAL_LINK_FIELD.toPresentationSales],
        )) as DealRow[];
        const linkOf = (deal: DealRow): number | null =>
            positiveId(deal[TMC_DEAL_LINK_FIELD.toPresentationSales]);
        const linked = deals.filter(linkOf);
        if (!linked.length) return 0;

        const presentations = await this.readClosed(
            linked.map(deal => Number(linkOf(deal))),
        );
        let moved = 0;
        for (const deal of linked) {
            if (moved >= options.maxPerRun) break;
            const presentation = presentations.get(Number(linkOf(deal)));
            if (!presentation) continue;
            const outcome = await this.outcomeOf(presentation, deal);
            const stage = outcome ? tmcRequestStageId(tmc, outcome) : null;
            if (!stage) continue;
            this.logger.log(
                `${domain}: ${options.dryRun ? '[холостой ход] ' : ''}сделка ТМЦ ${deal.ID} отстала от презентации ${presentation.ID} — ${stage}`,
            );
            if (!options.dryRun) {
                await bitrix.deal.update(Number(deal.ID), {
                    STAGE_ID: `C${tmc.bitrixId}:${stage}`,
                });
            }
            moved += 1;
        }
        return moved;
    }

    /** Закрытые презентации, которые больше часа никто не менял. */
    private async readClosed(ids: number[]): Promise<Map<number, DealRow>> {
        const rows = (await this.run.bitrix.deal.all(
            {
                '@ID': [...new Set(ids)],
                CLOSED: 'Y',
                '<=DATE_MODIFY': dayjs(this.run.now)
                    .subtract(GRACE_MINUTES, 'minute')
                    .toISOString(),
            } as never,
            ['ID', 'STAGE_SEMANTIC_ID', 'CATEGORY_ID'],
        )) as DealRow[];
        return new Map(rows.map(row => [Number(row.ID), row]));
    }

    private async outcomeOf(
        presentation: DealRow,
        deal: DealRow,
    ): Promise<TmcRequestOutcome | null> {
        if (presentation.STAGE_SEMANTIC_ID === 'S') {
            return TMC_REQUEST_OUTCOME.held;
        }
        if (presentation.STAGE_SEMANTIC_ID !== 'F') return null;
        const companyId = positiveId(deal.COMPANY_ID);
        // Без компании перенос от срыва не отличить.
        if (!companyId) return null;
        const open = await this.run.bitrix.deal.getList(
            {
                COMPANY_ID: companyId,
                CATEGORY_ID: presentation.CATEGORY_ID,
                CLOSED: 'N',
            } as never,
            ['ID'],
        );
        return open?.result?.length ? null : TMC_REQUEST_OUTCOME.notHeld;
    }
}
