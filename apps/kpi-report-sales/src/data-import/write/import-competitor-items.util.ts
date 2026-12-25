import {
    ImportFieldEntity,
    ImportPortalFields,
    ImportWriteFieldMap,
    listItemKey,
    LiveCompanyFields,
    portalFieldByCode,
} from '@lib/data-import';
import {
    findPbxSalesEventField,
    PBX_SALES_EVENT_FIELD_CODES,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import {
    PBX_CONCURENT_BRAND_CODES,
    PbxConcurentBrandCode,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';

/** Варианты «Конкурентов» из типизации: item-код и название. */
function concurentItems(): { code: PbxConcurentBrandCode; name: string }[] {
    const field = findPbxSalesEventField(
        PBX_SALES_EVENT_FIELD_CODES.concurents_multiple,
    );
    // Тип элементов общего реестра не сужается по коду поля — берём форму
    // «код + название» и сверяем код с брендами поля.
    const items: readonly { code: string; name?: unknown }[] =
        field?.items ?? [];
    return items.flatMap(item => {
        const code = Object.values(PBX_CONCURENT_BRAND_CODES).find(
            brand => brand === item.code,
        );
        return code && typeof item.name === 'string'
            ? [{ code, name: item.name }]
            : [];
    });
}

/**
 * ID вариантов «Конкурентов» поля `fieldName` сущности: из PortalModel (если
 * поле — наше), иначе — по названию варианта на портале. У компании и
 * контакта одинаковые списки, но разные ID.
 */
export function competitorPortalItemIds(input: {
    portal: ImportPortalFields;
    entity: ImportFieldEntity;
    fieldName: string;
    live: LiveCompanyFields;
}): ImportWriteFieldMap['competitorItemIds'] {
    const { portal, entity, fieldName, live } = input;
    const own = portalFieldByCode(
        portal,
        entity,
        PBX_SALES_EVENT_FIELD_CODES.concurents_multiple,
    );
    const ownName = own ? portal.getFieldBitrixId(own) : null;
    const liveItems = live[fieldName]?.items ?? [];
    const result: ImportWriteFieldMap['competitorItemIds'] = {};
    for (const item of concurentItems()) {
        const fromModel =
            ownName === fieldName
                ? own?.items?.find(i => i.code === item.code)?.bitrixId
                : undefined;
        const fromLive = liveItems.find(
            i => listItemKey(String(i.VALUE ?? '')) === listItemKey(item.name),
        )?.ID;
        const id = Number(fromModel ?? fromLive);
        if (Number.isInteger(id) && id > 0) result[item.code] = id;
    }
    return result;
}
