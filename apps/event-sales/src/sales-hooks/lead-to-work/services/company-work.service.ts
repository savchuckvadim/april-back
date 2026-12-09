import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    needsCompanyWork,
    pickCompanyWorkDeal,
} from '../lib/company-work-join';
import { LeadToWorkContext } from './lead-to-work-context.service';

type BxRow = Record<string, unknown>;

/** Лид пачки: намерение и прочитанный контекст. */
export interface ICompanyWorkEntry {
    leadId: number;
    isXo: 'Y' | 'N';
    ctx: LeadToWorkContext;
}

const DEAL_SELECT = ['*', 'UF_*'];
/** Свежие — первыми: list отдаёт ≤ 50 строк, свежая работа не теряется. */
const DEAL_ORDER = { DATE_MODIFY: 'DESC', ID: 'DESC' } as const;

/**
 * Открытая «ОП Основная» компании для конвертации (isXo=N): находит её
 * одним батчем и подставляет в контекст лида как `existingOurDeal` с
 * пометкой `joinedToCompanyWork` — дальше работает обычная ветка
 * «сделка уже есть»: новая не создаётся, стадия и ответственный сделки
 * не трогаются, задачи лида переезжают в неё (см. company-work-join).
 *
 * ЧИТАЕТ через общую карту batch-команд инстанса — звать строго до первой
 * записи буфера. Не @Injectable: инстанс Битрикса приходит в конструктор.
 */
export class CompanyWorkService {
    private readonly logger = new Logger(CompanyWorkService.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** leadId → контекст с подставленной сделкой компании (только найденные). */
    async attach(
        entries: readonly ICompanyWorkEntry[],
    ): Promise<Map<number, LeadToWorkContext>> {
        const out = new Map<number, LeadToWorkContext>();
        const baseCategoryId = this.baseCategoryId();
        if (!baseCategoryId) return out;

        const wanted = entries.filter(entry =>
            needsCompanyWork(
                {
                    isXo: entry.isXo,
                    isConverted: entry.ctx.isConverted,
                    companyId: this.companyIdOf(entry.ctx),
                    ownDeals: this.ownDeals(entry.ctx),
                },
                baseCategoryId,
            ),
        );
        if (!wanted.length) return out;

        const dealsByCompany = await this.readOpenDeals(
            [...new Set(wanted.map(entry => this.companyIdOf(entry.ctx)!))],
            baseCategoryId,
        );
        for (const entry of wanted) {
            const companyId = this.companyIdOf(entry.ctx)!;
            const deal = pickCompanyWorkDeal(
                dealsByCompany.get(companyId) ?? [],
                baseCategoryId,
            );
            if (!deal) continue;
            this.logger.log(
                `[company-work] lead=${entry.leadId}: открыта ОП Основная ${String(deal.ID)} компании ${companyId} — присоединяем`,
            );
            out.set(entry.leadId, {
                ...entry.ctx,
                existingOurDeal:
                    deal as unknown as LeadToWorkContext['existingOurDeal'],
                joinedToCompanyWork: true,
                warnings: [
                    ...entry.ctx.warnings,
                    `У компании открыта ОП Основная (сделка ${String(deal.ID)}): лид присоединён к ней, новая сделка не создана`,
                ],
            });
        }
        return out;
    }

    private async readOpenDeals(
        companyIds: readonly number[],
        baseCategoryId: string,
    ): Promise<Map<number, BxRow[]>> {
        for (const id of companyIds) {
            this.bitrix.batch.deal.getList(
                `cw_co_${id}`,
                {
                    COMPANY_ID: id,
                    CATEGORY_ID: baseCategoryId,
                    CLOSED: 'N',
                } as never,
                DEAL_SELECT,
                DEAL_ORDER,
            );
        }
        const flat = new Map<string, unknown>();
        for (const chunk of await this.bitrix.api.callBatchWithConcurrency(1)) {
            for (const [cmd, value] of Object.entries(
                (chunk?.result ?? {}) as Record<string, unknown>,
            )) {
                flat.set(cmd, value);
            }
        }
        const out = new Map<number, BxRow[]>();
        for (const id of companyIds) {
            out.set(id, this.rowsOf(flat.get(`cw_co_${id}`)));
        }
        return out;
    }

    private ownDeals(ctx: LeadToWorkContext): BxRow[] {
        return [
            ctx.existingOurDeal,
            ...ctx.convertedDeals,
            ...ctx.fromLeadDeals,
        ]
            .filter(deal => !!deal)
            .map(deal => deal as unknown as BxRow);
    }

    private companyIdOf(ctx: LeadToWorkContext): number | null {
        const id = Number((ctx.company as unknown as BxRow | null)?.ID);
        return Number.isFinite(id) && id > 0 ? id : null;
    }

    private baseCategoryId(): string | null {
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        return category ? String(category.bitrixId) : null;
    }

    private rowsOf(raw: unknown): BxRow[] {
        const list = Array.isArray(raw)
            ? raw
            : raw && typeof raw === 'object'
              ? ((raw as { items?: unknown }).items ?? [])
              : [];
        return Array.isArray(list)
            ? list.filter(
                  (row): row is BxRow => !!row && typeof row === 'object',
              )
            : [];
    }
}
