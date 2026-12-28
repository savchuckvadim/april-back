import type { IBXDeal } from '@lib/bitrix';
import { buildCrmRefValue } from '@lib/bitrix/domain/crm/utils/crm-ref-format.util';
import type { IBXField } from '@lib/bitrix/domain/crm/fields/bx-field.interface';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/**
 * Код поля сделки, которым сервисная сделка связывается с базовой сделкой
 * отдела продаж.
 *
 * `to_sale_deal` («Связанная продажа») — единственное поле в канонах pbx,
 * которое стоит на сделке и хранит ССЫЛКУ НА СДЕЛКУ
 * (libs/portal-lib/pbx/domain/src/field/type/sales/event/pbx-sales-event-field.type.ts).
 * Отдельного «базовая сделка поставки» в канонах нет, заводить новое поле —
 * отдельная работа по установщику портала.
 *
 * Связь пишется мягко: нет поля на портале — просто не пишем, создание сделки
 * из-за этого не падает, а поиск существующей сделки откатывается на поиск по
 * компании.
 */
export const SERVICE_DEAL_BASE_DEAL_FIELD_CODE = 'to_sale_deal';

/** Имя поля-связи на портале (`UF_CRM_…`); поля нет — пустая строка. */
export const baseDealLinkFieldId = (
    portalModel: Pick<PortalModel, 'getDealFieldBitrixIdByCode'>,
): string =>
    portalModel.getDealFieldBitrixIdByCode(SERVICE_DEAL_BASE_DEAL_FIELD_CODE);

/**
 * В поле разрешены только сделки. От этого зависит формат значения: такое поле
 * хранит голый id, а `D_159701` Битрикс молча отбрасывает.
 */
export const acceptsOnlyDeals = (
    field: Pick<IBXField, 'SETTINGS'> | undefined,
): boolean => {
    const settings: Record<string, unknown> = { ...field?.SETTINGS };
    const allowed = Object.keys(settings).filter(key => settings[key] === 'Y');
    return allowed.length === 1 && allowed[0] === 'DEAL';
};

/**
 * Значения поля-связи для записи в сервисную сделку.
 * Пустой объект — поля нет на портале.
 */
export const buildBaseDealLinkValues = (
    portalModel: Pick<PortalModel, 'getDealFieldBitrixIdByCode'>,
    baseDealId: number,
    isDealOnly: boolean,
): Partial<IBXDeal> => {
    const fieldId = baseDealLinkFieldId(portalModel);
    return fieldId
        ? {
              [fieldId]: buildCrmRefValue(
                  isDealOnly ? ['DEAL'] : [],
                  'DEAL',
                  baseDealId,
              ),
          }
        : {};
};

/**
 * Обе формы значения — для фильтра поиска: не знаем, как поле настроено на
 * конкретном портале, поэтому ищем и по `D_159701`, и по `159701`.
 */
export const buildBaseDealLinkFilterValues = (baseDealId: number): string[] => [
    buildCrmRefValue([], 'DEAL', baseDealId),
    String(baseDealId),
];
