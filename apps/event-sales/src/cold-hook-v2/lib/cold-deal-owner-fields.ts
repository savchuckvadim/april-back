import { IBXDeal } from '@/modules/bitrix';
import { ColdOwner } from '../services/enities/cold-owner.type';
import {
    ColdNewDealClient,
    coldNewDealContactFields,
} from './cold-new-deal-client';

/**
 * Привязка сделки к клиенту. Компания пишется всегда (v1 ставит её и на
 * update основной). Контакты клиента — только на НОВЫЕ сделки: у
 * существующей основной свои связи, а CONTACT_IDS в обновлении отвязал
 * бы их. Лид входной сделки — только новым сделкам клиента без компании.
 */
export const coldDealOwnerFields = (
    owner: ColdOwner,
    isNew: boolean,
    client: ColdNewDealClient,
): Partial<IBXDeal> => {
    const contacts = isNew
        ? coldNewDealContactFields(owner, client.contactIds)
        : {};
    if (owner.kind === 'company') {
        return { COMPANY_ID: owner.companyId.toString(), ...contacts };
    }
    if (!isNew) return {};
    return {
        ...contacts,
        ...(owner.leadId ? { LEAD_ID: String(owner.leadId) } : {}),
    };
};
