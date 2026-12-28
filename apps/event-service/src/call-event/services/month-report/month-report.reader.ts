import { BitrixService, IBXDeal, IBXItem } from '@/modules/bitrix';
import { IBXProductRowRow } from '@/modules/bitrix/domain/crm/product-row/interface/bx-product-row.interface';
import { BitrixOwnerType } from '@/modules/bitrix/domain/enums/bitrix-constants.enum';
import { taskCrmBinding } from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { PbxServiceMonthFieldCode } from '@lib/portal-lib/pbx';
import { EnumOrkFieldCode } from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { IPSmart } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { OrkFieldResolver, OrkHistoryRow } from '../../../ork-history';
import { readStrictBatch } from '../../../shared/batch/strict-batch';
import { CallEventContext } from '../../lib/call-event.context';
import { monthRange } from '../../lib/service-dates.util';
import { ClientContactReader } from './client-contact.reader';
import { MonthReportSource } from './month-report.type';

/** Читает всё, из чего собираются карточки месяца. Ничего не пишет. */
export class MonthReportReader {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly ctx: CallEventContext,
        private readonly smart: IPSmart,
    ) {}

    async load(): Promise<MonthReportSource> {
        const { contactIds, deal } = await this.loadLinks();
        const contacts = await new ClientContactReader(
            this.bitrix,
            this.ctx,
        ).load(contactIds);
        return {
            contacts,
            deal,
            productNames: await this.loadProducts(
                Number(deal?.ID) || this.ctx.dealId,
            ),
            history: await this.loadHistory(),
            cards: await this.loadCards(),
        };
    }

    /** Контакты компании и её сервисная сделка. */
    private async loadLinks(): Promise<{
        contactIds: number[];
        deal: IBXDeal | null;
    }> {
        const { companyId, dealId, portal } = this.ctx;
        const category = portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.service_base,
        );
        this.bitrix.batch.company.contactItemsGet('contacts', companyId);
        if (category) {
            this.bitrix.batch.deal.getList(
                'deals',
                {
                    COMPANY_ID: String(companyId),
                    CATEGORY_ID: String(category.bitrixId),
                },
                ['*', 'UF_*'],
                { ID: 'DESC' },
                -1,
            );
        }
        const answers = await readStrictBatch(this.bitrix);
        const contacts = answers.get('contacts') as { CONTACT_ID: number }[];
        const deals = (answers.get('deals') ?? []) as IBXDeal[];
        return {
            contactIds: contacts.map(({ CONTACT_ID }) => Number(CONTACT_ID)),
            deal:
                deals.find(({ ID }) => Number(ID) === dealId) ??
                deals[0] ??
                null,
        };
    }

    private async loadProducts(dealId: number): Promise<string[]> {
        if (!dealId) return [];
        this.bitrix.batch.productRow.list('products', {
            '=ownerType': BitrixOwnerType.DEAL,
            '=ownerId': dealId,
        });
        const { productRows } = (await readStrictBatch(this.bitrix)).get(
            'products',
        ) as { productRows?: IBXProductRowRow[] };
        return (productRows ?? []).flatMap(({ productName }) =>
            productName ? [productName] : [],
        );
    }

    private async loadHistory(): Promise<OrkHistoryRow[]> {
        const { list, companyId } = this.ctx;
        const crm = new OrkFieldResolver(list).exactKey(EnumOrkFieldCode.crm);
        const rows = await this.bitrix.listItem.all({
            IBLOCK_ID: String(list.bitrixId),
            filter: { [crm]: taskCrmBinding('COMPANY', companyId) },
        });
        return rows as unknown as OrkHistoryRow[];
    }

    private async loadCards(): Promise<IBXItem[]> {
        const { portal, companyId, receivedAt } = this.ctx;
        const company = portal.getSmartFieldByCode(
            this.smart,
            PbxServiceMonthFieldCode.crm_company,
        );
        if (!company?.bitrixId) {
            throw new Error('в «Отчёте за месяц» нет поля «Компания»');
        }
        const month = monthRange(receivedAt);
        return this.bitrix.item.listAll(String(this.smart.entityTypeId), {
            [company.bitrixId]: companyId,
            '>=createdTime': month.from,
            '<createdTime': month.to,
        });
    }
}
