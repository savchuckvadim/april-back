import { CRM_REF_PREFIX } from '@lib/bitrix/domain/crm/utils/crm-ref-format.util';
import type { CallReportDealFamily } from '@lib/call-lib/call-report/services/call-report-deal-family.service';
import type { CallPassport } from '../call-context-builder.service';

/**
 * Ссылки связки сделок клиента для истории (правило client_story) — чистые
 * функции. Связка: своя карточка звонка (сделка или лид), основная сделка,
 * ХО-сделка и презентационная сделка из раскладки связей.
 */

/** Карточка-владелец звонка в паспорте. */
export type ClientStoryOwnerRefs = Pick<
    CallPassport,
    'entityType' | 'entityId'
>;

/** Сущность связки: тип как в строке расшифровки и паспорте, id. */
export interface ClientStoryLink {
    entityType: 'deal' | 'lead';
    entityId: number;
}

/** Сделки связки из раскладки (основная, ХО, презентация) без пустых. */
function familyDealIds(family: CallReportDealFamily | null): number[] {
    if (!family) return [];
    return [
        family.mainDealId,
        family.xoDealId,
        family.presentationDealId,
    ].filter((id): id is number => typeof id === 'number' && id > 0);
}

/** Раскладка нашла хоть одну сделку связки. */
export const hasFamilyDeals = (family: CallReportDealFamily | null): boolean =>
    familyDealIds(family).length > 0;

/** Сущности связки без повторов: своя карточка первой. */
export function clientStoryLinks(
    owner: ClientStoryOwnerRefs,
    family: CallReportDealFamily | null,
): ClientStoryLink[] {
    const links: ClientStoryLink[] = [];
    const add = (link: ClientStoryLink): void => {
        if (
            !links.some(
                item =>
                    item.entityType === link.entityType &&
                    item.entityId === link.entityId,
            )
        ) {
            links.push(link);
        }
    };
    if (owner.entityType && owner.entityId) {
        add({ entityType: owner.entityType, entityId: owner.entityId });
    }
    for (const id of familyDealIds(family)) {
        add({ entityType: 'deal', entityId: id });
    }
    return links;
}

/** Ссылки связки в формате crm-поля списка отчётности (D_/L_). */
export function clientStoryCrmRefs(
    links: readonly ClientStoryLink[],
): string[] {
    return links.map(
        link =>
            `${link.entityType === 'deal' ? CRM_REF_PREFIX.DEAL : CRM_REF_PREFIX.LEAD}_${link.entityId}`,
    );
}

/** Пары (тип, id) для хранилища расшифровок. */
export function clientStoryEntityRefs(
    links: readonly ClientStoryLink[],
): { entityType: string; entityId: string }[] {
    return links.map(link => ({
        entityType: link.entityType,
        entityId: String(link.entityId),
    }));
}
