import {
    CRM_REF_PREFIX,
    type CrmRefEntityType,
} from '@lib/bitrix/domain/crm/utils/crm-ref-format.util';
import {
    firstScalar,
    resolveCompanyId,
} from '../../shared/lib/list-element-value.util';

/** Привязки записи к CRM. */
export interface DayStoreCrmBindings {
    dealId: number | null;
    companyId: number | null;
    leadId: number | null;
    contactId: number | null;
}

/** Первый id привязки типа из значений поля CRM (`D_12`, `CO_7`…). */
function firstRefId(
    refs: readonly string[],
    entityType: CrmRefEntityType,
): number | null {
    const prefix = `${CRM_REF_PREFIX[entityType]}_`;
    for (const ref of refs) {
        if (!ref.startsWith(prefix)) continue;
        const id = Number(ref.slice(prefix.length));
        if (Number.isInteger(id) && id > 0) return id;
    }
    return null;
}

/** Число из поля «Контакт» (в т. ч. с префиксом); нет — null. */
function directId(raw: unknown): number | null {
    const text = firstScalar(raw);
    if (!text) return null;
    const id = Number(text.replace(/\D/g, ''));
    return Number.isInteger(id) && id > 0 ? id : null;
}

/**
 * Привязки из поля CRM: сделка, компания, лид, контакт — первые по типу.
 * Компания и контакт — сначала из своих полей записи, иначе из CRM. Голые
 * числа в поле CRM (поле на один тип) не разбираются: тип неизвестен.
 */
export function resolveCrmBindings(
    crmRefs: readonly string[],
    companyRaw: unknown,
    contactRaw: unknown,
): DayStoreCrmBindings {
    return {
        dealId: firstRefId(crmRefs, 'DEAL'),
        companyId: resolveCompanyId(companyRaw, crmRefs),
        leadId: firstRefId(crmRefs, 'LEAD'),
        contactId: directId(contactRaw) ?? firstRefId(crmRefs, 'CONTACT'),
    };
}
