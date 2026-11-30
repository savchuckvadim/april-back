import { BitrixOwnerTypeId, type BitrixService } from '@lib/bitrix';
import type { IBXActivity } from '@lib/bitrix/domain/activity/interfaces/bx-activity.interface';
import {
    companyIdFromBindings,
    contactIdFromBindings,
    dealIdForCaller,
    primaryCompanyId,
    type ClientCardDealCandidate,
} from './client-card-deal.util';

/** Клиент звонка и найденная для контекста сделка; что не нашлось — null. */
export interface ClientCardMatch {
    dealId: number | null;
    companyId: number | null;
    contactId: number | null;
}

/** Компания и контакт дела звонка. */
type ClientOfCall = Pick<ClientCardMatch, 'companyId' | 'contactId'>;

/**
 * Клиент звонка не из сделки и не из лида и сделка для КОНТЕКСТА (звонок
 * берётся и без сделки — решение владельца 30.11.2026).
 *
 * Компания звонка: владелец-компания — она сама; иначе компания из связей
 * дела (у звонка из карточки контакта и у дела смарт-процесса в связях есть
 * контакт и компания), иначе компания контакта. Сделка: самая свежая открытая
 * сделка этой компании в «ОП Основная» (нет компании — сделка контакта);
 * сначала сделка звонившего, нет — сделка любого ответственного; нет — null.
 *
 * НЕ Injectable: создаётся на один проход сканера под конкретный экземпляр
 * `bitrix` портала, открытые сделки клиента кэшируются на время жизни
 * экземпляра — одна компания встречается в проходе много раз (одним поиском
 * на всех звонивших). Сбой Битрикса не кэшируется и уходит вызывающему.
 */
export class ClientCardDealFinder {
    private readonly dealsByClient = new Map<
        string,
        Promise<ClientCardDealCandidate[]>
    >();
    private readonly companyByContact = new Map<
        number,
        Promise<number | null>
    >();

    /**
     * @param categoryId Номер воронки «ОП Основная» на портале (из PortalModel);
     * null — воронки нет, сделки не ищем, клиент определяется как обычно.
     */
    constructor(
        private readonly bitrix: BitrixService,
        private readonly categoryId: string | null,
    ) {}

    async find(
        activity: IBXActivity,
        activityId: number,
        callerUserId: number,
    ): Promise<ClientCardMatch> {
        const client = await this.clientOf(activity, activityId);
        const dealId = await this.dealOf(client, callerUserId);
        return { ...client, dealId };
    }

    /** Компания и контакт дела: владелец, связи дела, компания контакта. */
    private async clientOf(
        activity: IBXActivity,
        activityId: number,
    ): Promise<ClientOfCall> {
        const ownerType = Number(activity.OWNER_TYPE_ID);
        const ownerId = Number(activity.OWNER_ID);
        if (ownerType === Number(BitrixOwnerTypeId.COMPANY)) {
            return { companyId: ownerId, contactId: null };
        }
        const bindings = await this.bitrix.activity.bindingList(activityId);
        const contactId =
            ownerType === Number(BitrixOwnerTypeId.CONTACT)
                ? ownerId
                : contactIdFromBindings(bindings);
        const companyId =
            companyIdFromBindings(bindings) ??
            (contactId !== null ? await this.companyOf(contactId) : null);
        return { companyId, contactId };
    }

    private async dealOf(
        client: ClientOfCall,
        callerUserId: number,
    ): Promise<number | null> {
        if (this.categoryId === null) return null;
        const { companyId, contactId } = client;
        const filter =
            companyId !== null
                ? {
                      key: `company:${companyId}`,
                      by: { COMPANY_ID: String(companyId) },
                  }
                : contactId !== null
                  ? {
                        key: `contact:${contactId}`,
                        by: { CONTACT_ID: contactId },
                    }
                  : null;
        if (!filter) return null;
        const categoryId = this.categoryId;
        const deals = await this.cached(this.dealsByClient, filter.key, () =>
            this.openDeals(filter.by, categoryId),
        );
        return dealIdForCaller(deals, callerUserId);
    }

    private companyOf(contactId: number): Promise<number | null> {
        return this.cached(this.companyByContact, contactId, async () => {
            const items = await this.bitrix.contact.companyItemsGet(contactId);
            return primaryCompanyId(items.result ?? []);
        });
    }

    /** Открытые сделки клиента в «ОП Основная» — с ответственным и датой изменения. */
    private async openDeals(
        client: { COMPANY_ID: string } | { CONTACT_ID: number },
        categoryId: string,
    ): Promise<ClientCardDealCandidate[]> {
        const response = await this.bitrix.deal.getList(
            { ...client, CATEGORY_ID: categoryId, CLOSED: 'N' },
            ['ID', 'DATE_MODIFY', 'ASSIGNED_BY_ID'],
            { DATE_MODIFY: 'DESC' },
        );
        return response.result ?? [];
    }

    /** Кэш на проход; отказ из кэша убирается — следующий звонок попробует снова. */
    private cached<K, V>(
        store: Map<K, Promise<V>>,
        key: K,
        load: () => Promise<V>,
    ): Promise<V> {
        const hit = store.get(key);
        if (hit) return hit;
        const pending = load();
        store.set(key, pending);
        pending.catch(() => store.delete(key));
        return pending;
    }
}
