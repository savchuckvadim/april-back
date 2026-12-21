import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { parseSaleSourceField } from '@lib/shared/lib/deal-finance/sale-source-field';
import { saleSourceDealFieldId, saleSourceDealFields } from './sale-source';

/** Семантика стадии «успех» в crm.deal.list. */
const STAGE_SEMANTIC_WON = 'S';
const DEAL_LINK = /^D_(\d+)$/;
const ISO_MONTH = /^(\d{4}-\d{2})/;

/** Основная сделка продажи, в которую пишется источник. */
export interface SaleSourceDeal {
    readonly id: number;
    /** Месяц закрытия `YYYY-MM` (ключ месяца «Финансов»); нет — null. */
    readonly closeMonth: string | null;
    /** Коды источников в поле сейчас; пусто — []. */
    readonly current: readonly string[];
}

/**
 * Источники продажи в поле основной сделки ВНЕ отчёта — правка признаков
 * уже отправленной продажи. Отчёт пишет поле сам (SalesBaseDealService
 * через {@link saleSourceDealFields}); здесь — та же запись (коды через
 * запятую) одним полем прямым `crm.deal.update`.
 *
 * NOTE: не `@Injectable` — создаётся `new` рядом со своим BitrixService.
 */
export class SaleSourceDealWriter {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** Поле «Источник продажи» установлено на портале. */
    get hasField(): boolean {
        return saleSourceDealFieldId(this.portal) !== '';
    }

    /**
     * Основная сделка среди привязок записи (`D_…`): воронка «ОП Основная»,
     * выигранная — первой. Привязок или воронки нет — null.
     */
    async findBaseDeal(crm: readonly string[]): Promise<SaleSourceDeal | null> {
        const ids = crm
            .map(link => DEAL_LINK.exec(link)?.[1])
            .filter((id): id is string => Boolean(id));
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!ids.length || !category) return null;
        const fieldId = saleSourceDealFieldId(this.portal);
        const deals = await this.bitrix.deal.all(
            { '=ID': ids, CATEGORY_ID: String(category.bitrixId) },
            ['ID', 'CLOSEDATE', 'STAGE_SEMANTIC_ID', fieldId].filter(Boolean),
        );
        const deal =
            deals.find(item => item.STAGE_SEMANTIC_ID === STAGE_SEMANTIC_WON) ??
            deals[0];
        return deal ? this.toDeal(deal, fieldId) : null;
    }

    /** Записать коды (пусто — очистить); поля нет — false, без запроса. */
    async write(dealId: number, codes: readonly string[]): Promise<boolean> {
        const fields = saleSourceDealFields(this.portal, codes);
        if (!Object.keys(fields).length) return false;
        await this.bitrix.deal.update(dealId, fields);
        return true;
    }

    private toDeal(deal: IBXDeal, fieldId: string): SaleSourceDeal {
        return {
            id: Number(deal.ID),
            closeMonth:
                ISO_MONTH.exec(String(deal.CLOSEDATE ?? ''))?.[1] ?? null,
            current: fieldId ? parseSaleSourceField(deal[fieldId]) : [],
        };
    }
}
