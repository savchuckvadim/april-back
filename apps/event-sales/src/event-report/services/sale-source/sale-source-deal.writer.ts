import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { parseSaleSourceField } from '@lib/shared/lib/deal-finance/sale-source-field';
import { saleSourceDealFieldId, saleSourceDealFields } from './sale-source';

/** Семантика стадии «успех» в crm.deal.list. */
const STAGE_SEMANTIC_WON = 'S';
const DEAL_LINK = /^D_(\d+)$/;
/**
 * День закрытия — дата в начале строки CLOSEDATE, как её отдал Битрикс:
 * по ней `>=CLOSEDATE` «Финансов» кладёт сделку в месяц (closeDayOf в
 * kpi-report-sales). Без перевода в пояс: у поля-даты он только сдвигает.
 */
const CLOSE_DAY = /^(\d{4}-\d{2}-\d{2})/;

/** Основная сделка среди привязок записи — кандидат на запись источников. */
export interface SaleSourceDeal {
    readonly id: number;
    /** Сделка выиграна (стадия «успех»). */
    readonly won: boolean;
    /** Месяц закрытия `YYYY-MM` (ключ месяца «Финансов»); нет — null. */
    readonly closeMonth: string | null;
    /** День закрытия `YYYY-MM-DD` (как в «Финансах»); нет — null. */
    readonly closeDay: string | null;
    /** Коды источников в поле сейчас; пусто — []. */
    readonly current: readonly string[];
}

/**
 * Источники продажи в поле основной сделки ВНЕ отчёта — правка признаков
 * уже отправленной продажи. Отчёт пишет поле сам (SalesBaseDealService
 * через {@link saleSourceDealFields}); здесь — та же запись (коды через
 * запятую) одним полем прямым `crm.deal.update`. Какую сделку писать,
 * решает {@link pickSaleSourceDeal} — здесь только кандидаты.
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
     * Все сделки «ОП Основная» среди привязок записи (`D_…`), любой стадии,
     * одним вызовом — выбирает {@link pickSaleSourceDeal}. Привязок или
     * воронки нет — пусто.
     */
    async findSaleDeals(crm: readonly string[]): Promise<SaleSourceDeal[]> {
        const ids = crm
            .map(link => DEAL_LINK.exec(link)?.[1])
            .filter((id): id is string => Boolean(id));
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!ids.length || !category) return [];
        const fieldId = saleSourceDealFieldId(this.portal);
        const deals = await this.bitrix.deal.all(
            { '=ID': ids, CATEGORY_ID: String(category.bitrixId) },
            ['ID', 'CLOSEDATE', 'STAGE_SEMANTIC_ID', fieldId].filter(Boolean),
        );
        return deals.map(deal => this.toDeal(deal, fieldId));
    }

    /** Записать коды (пусто — очистить); поля нет — false, без запроса. */
    async write(dealId: number, codes: readonly string[]): Promise<boolean> {
        const fields = saleSourceDealFields(this.portal, codes);
        if (!Object.keys(fields).length) return false;
        await this.bitrix.deal.update(dealId, fields);
        return true;
    }

    private toDeal(deal: IBXDeal, fieldId: string): SaleSourceDeal {
        const closeDay =
            CLOSE_DAY.exec(String(deal.CLOSEDATE ?? ''))?.[1] ?? null;
        return {
            id: Number(deal.ID),
            won: deal.STAGE_SEMANTIC_ID === STAGE_SEMANTIC_WON,
            closeMonth: closeDay ? closeDay.slice(0, 7) : null,
            closeDay,
            current: fieldId ? parseSaleSourceField(deal[fieldId]) : [],
        };
    }
}
