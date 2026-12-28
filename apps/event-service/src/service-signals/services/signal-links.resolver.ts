import { BitrixService, IBXContact, IBXDeal } from '@/modules/bitrix';
import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { extractCrmIds } from '../../ork-history';
import { BatchOutcome, sendStrictBatch } from '../../shared/batch/strict-batch';
import { LinkedSignal, ServiceSignal } from '../types/service-signal.type';

type ContactRow = Pick<IBXContact, 'ID' | 'COMPANY_ID'>;
type DealRow = Pick<IBXDeal, 'ID' | 'CLOSED'>;

const contactsCmd = (signal: ServiceSignal, index: number): string =>
    `contacts_${signal.taskId}_${index}`;
const dealsCmd = (companyId: number | null): string => `deals_${companyId}`;

/**
 * Находит контакт сигнала по почте и сервисную сделку компании. Всё
 * читается одной пачкой, в Битрикс ничего не пишется.
 */
export class SignalLinksResolver {
    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    async resolve(signals: readonly ServiceSignal[]): Promise<LinkedSignal[]> {
        if (!signals.length) return [];
        const outcome = await this.read(signals);
        const errors = new Map(
            outcome.failures.map(({ cmd, text }) => [cmd, text]),
        );
        return signals.map(signal => {
            const contactCmds = signal.emails.map((_, index) =>
                contactsCmd(signal, index),
            );
            const cmds = [...contactCmds, dealsCmd(signal.companyId)];
            const own = extractCrmIds(signal.links);
            return {
                ...signal,
                contactId:
                    this.pickContact(
                        contactCmds.flatMap(cmd =>
                            this.rows<ContactRow>(outcome, cmd),
                        ),
                        signal.companyId,
                    ) ?? own.contactId,
                dealId:
                    own.dealId ??
                    this.pickDeal(
                        this.rows<DealRow>(outcome, dealsCmd(signal.companyId)),
                    ),
                linkError: cmds
                    .map(cmd => errors.get(cmd))
                    .find(error => error !== undefined),
            };
        });
    }

    private async read(
        signals: readonly ServiceSignal[],
    ): Promise<BatchOutcome> {
        for (const signal of signals) {
            signal.emails.forEach((email, index) =>
                this.bitrix.batch.contact.getList(
                    contactsCmd(signal, index),
                    {
                        EMAIL: toBatchSafeText(email),
                    } as unknown as Partial<IBXContact>,
                    ['ID', 'COMPANY_ID'],
                ),
            );
        }
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.service_base,
        );
        const companyIds = new Set(signals.map(signal => signal.companyId));
        for (const companyId of companyIds) {
            if (!companyId || !category?.bitrixId) continue;
            this.bitrix.batch.deal.getList(
                dealsCmd(companyId),
                {
                    COMPANY_ID: String(companyId),
                    CATEGORY_ID: String(category.bitrixId),
                },
                ['ID', 'CLOSED'],
                { ID: 'DESC' },
                -1,
            );
        }
        return sendStrictBatch(this.bitrix);
    }

    /** Сначала контакт той же компании: одна почта бывает у нескольких. */
    private pickContact(
        contacts: readonly ContactRow[],
        companyId: number | null,
    ): number | null {
        const contact =
            contacts.find(row => Number(row.COMPANY_ID) === companyId) ??
            contacts[0];
        return contact ? Number(contact.ID) : null;
    }

    /** Последняя открытая сделка; все закрыты — просто последняя. */
    private pickDeal(deals: readonly DealRow[]): number | null {
        const deal = deals.find(row => row.CLOSED !== 'Y') ?? deals[0];
        return deal ? Number(deal.ID) : null;
    }

    private rows<T>(outcome: BatchOutcome, cmd: string): T[] {
        const rows = outcome.results.get(cmd);
        return Array.isArray(rows) ? (rows as T[]) : [];
    }
}
