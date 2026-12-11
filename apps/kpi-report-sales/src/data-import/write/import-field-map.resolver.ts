import {
    IMPORT_FIELD_TARGET_DEFAULT_CODE,
    IMPORT_FIELD_TARGET_KIND,
    IMPORT_FIELD_TARGET_LABEL,
    IMPORT_FIELD_TARGETS,
    ImportCompanyDraft,
    ImportFieldKind,
    ImportFieldMapOverride,
    ImportFieldTarget,
    ImportRequisitePresets,
    ImportWriteFieldMap,
    listItemKey,
} from '@lib/data-import';
import {
    findPbxSalesEventField,
    PBX_SALES_EVENT_FIELD_CODES,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import {
    PBX_CONCURENT_BRAND_CODES,
    PbxConcurentBrandCode,
} from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';
import type { IField } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { ImportWriteBitrix } from './import-batch.sender';

/** Что резолверу нужно от PortalModel. */
export interface ImportPortalFields {
    getCompanyFieldByCode(code: string): IField | undefined;
    getFieldBitrixId(field: IField): string;
}

/** Поле компании портала из crm.company.fields. */
interface LiveField {
    type?: string;
    isMultiple?: boolean;
    items?: { ID?: string | number; VALUE?: string }[];
}

export interface ImportPreflight {
    map: ImportWriteFieldMap;
    presets: ImportRequisitePresets;
    warnings: string[];
    /** Значения «Названия списка», которых нет в списке портала. */
    missingListValues: string[];
}

/** XML_ID штатных шаблонов реквизитов (РФ). */
export const REQUISITE_PRESET_XML_ID = {
    org: '#CRM_REQUISITE_PRESET_DEF_RU_COMPANY#',
    ip: '#CRM_REQUISITE_PRESET_DEF_RU_INDIVIDUAL#',
} as const;

const TYPE_OF_KIND: Record<
    ImportFieldKind,
    { type: string; multiple: boolean }
> = {
    string: { type: 'string', multiple: false },
    stringMultiple: { type: 'string', multiple: true },
    money: { type: 'money', multiple: false },
    enumeration: { type: 'enumeration', multiple: false },
    enumerationMultiple: { type: 'enumeration', multiple: true },
};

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

/** Есть ли у компаний загрузки данные для цели. */
const HAS_DATA: Record<ImportFieldTarget, (c: ImportCompanyDraft) => boolean> =
    {
        region: c => !!c.region,
        segment: c => !!c.segment,
        listName: c => !!c.listName,
        listNameList: c => !!c.listName,
        amount: c => c.amount !== null,
        source: c => !!c.source,
        competitors: c => c.competitors.length > 0,
        competitorKit: c => c.competitors.some(m => !!m.kit),
        competitorRaw: c => c.competitors.length > 0,
        inn: c => !!c.inn,
        innPool: c => !!c.inn,
    };

/**
 * Preflight загрузки: карта «колонка → поле портала» (переопределение
 * портала → наше поле из PortalModel), сверка с живыми полями компании
 * (есть ли, подходит ли тип), варианты списков, шаблоны реквизитов. Поле
 * не найдено — колонка пропускается с предупреждением, загрузка не падает.
 * Ничего не пишет. Не @Injectable: инстанс домена приходит снаружи.
 */
export class ImportFieldMapResolver {
    constructor(
        private readonly bitrix: ImportWriteBitrix,
        private readonly portal: ImportPortalFields,
    ) {}

    async resolve(
        override: ImportFieldMapOverride,
        companies: readonly ImportCompanyDraft[],
    ): Promise<ImportPreflight> {
        const live = await this.liveFields();
        const warnings: string[] = [];
        const map: ImportWriteFieldMap = {
            fields: {},
            competitorItemIds: {},
            listNameItemIds: {},
        };
        for (const target of IMPORT_FIELD_TARGETS) {
            const used = companies.some(HAS_DATA[target]);
            const name = override[target] ?? this.ownFieldName(target);
            const kind = IMPORT_FIELD_TARGET_KIND[target];
            const label = IMPORT_FIELD_TARGET_LABEL[target];
            if (!name) {
                if (used && IMPORT_FIELD_TARGET_DEFAULT_CODE[target])
                    warnings.push(
                        `«${label}»: поле не установлено на портале — колонка пропущена.`,
                    );
                continue;
            }
            const field = live[name];
            const wanted = TYPE_OF_KIND[kind];
            if (!field) {
                if (used)
                    warnings.push(
                        `«${label}»: поля ${name} нет на портале — колонка пропущена.`,
                    );
                continue;
            }
            if (
                field.type !== wanted.type ||
                Boolean(field.isMultiple) !== wanted.multiple
            ) {
                if (used)
                    warnings.push(
                        `«${label}»: поле ${name} другого типа (${field.type ?? '?'}${field.isMultiple ? ', множественное' : ''}) — колонка пропущена.`,
                    );
                continue;
            }
            map.fields[target] = { target, fieldName: name, kind };
        }
        this.fillCompetitorItems(map, live);
        const missingListValues = this.fillListItems(map, live, companies);
        const presets = await this.presets(warnings, companies);
        return { map, presets, warnings, missingListValues };
    }

    /** Живые поля компании (один запрос). */
    async liveFields(): Promise<Record<string, LiveField>> {
        const response = (await this.bitrix.api.call(
            'crm.company.fields',
            {},
        )) as {
            result?: Record<string, LiveField>;
        };
        const result = response?.result;
        return result && typeof result === 'object' && !Array.isArray(result)
            ? result
            : {};
    }

    private ownFieldName(target: ImportFieldTarget): string | null {
        const code = IMPORT_FIELD_TARGET_DEFAULT_CODE[target];
        const field = code
            ? this.portal.getCompanyFieldByCode(code)
            : undefined;
        return field ? this.portal.getFieldBitrixId(field) : null;
    }

    /** Конкуренты: ID вариантов из PortalModel, иначе — по названию варианта. */
    private fillCompetitorItems(
        map: ImportWriteFieldMap,
        live: Record<string, LiveField>,
    ): void {
        const target = map.fields.competitors;
        if (!target) return;
        const typed = concurentItems();
        const own = this.portal.getCompanyFieldByCode(
            PBX_SALES_EVENT_FIELD_CODES.concurents_multiple,
        );
        const ownName = own ? this.portal.getFieldBitrixId(own) : null;
        const liveItems = live[target.fieldName]?.items ?? [];
        for (const item of typed) {
            const fromModel =
                ownName === target.fieldName
                    ? own?.items?.find(i => i.code === item.code)?.bitrixId
                    : undefined;
            const fromLive = liveItems.find(
                i =>
                    listItemKey(String(i.VALUE ?? '')) ===
                    listItemKey(item.name),
            )?.ID;
            const id = Number(fromModel ?? fromLive);
            if (Number.isInteger(id) && id > 0)
                map.competitorItemIds[item.code] = id;
        }
    }

    private fillListItems(
        map: ImportWriteFieldMap,
        live: Record<string, LiveField>,
        companies: readonly ImportCompanyDraft[],
    ): string[] {
        const target = map.fields.listNameList;
        if (!target) return [];
        for (const item of live[target.fieldName]?.items ?? []) {
            const id = Number(item.ID);
            if (item.VALUE && id > 0)
                map.listNameItemIds[listItemKey(item.VALUE)] = id;
        }
        const missing = new Map<string, string>();
        for (const company of companies) {
            const value = company.listName;
            if (value && !map.listNameItemIds[listItemKey(value)])
                missing.set(listItemKey(value), value);
        }
        return [...missing.values()];
    }

    private async presets(
        warnings: string[],
        companies: readonly ImportCompanyDraft[],
    ): Promise<ImportRequisitePresets> {
        const response = (await this.bitrix.api.call(
            'crm.requisite.preset.list',
            {
                select: ['ID', 'XML_ID', 'ACTIVE'],
            },
        )) as { result?: { ID?: string; XML_ID?: string; ACTIVE?: string }[] };
        const rows = Array.isArray(response?.result) ? response.result : [];
        const idOf = (xmlId: string): number | null => {
            const row = rows.find(r => r.XML_ID === xmlId && r.ACTIVE !== 'N');
            const id = Number(row?.ID);
            return id > 0 ? id : null;
        };
        const presets = {
            org: idOf(REQUISITE_PRESET_XML_ID.org),
            ip: idOf(REQUISITE_PRESET_XML_ID.ip),
        };
        const needs = (type: 'ORGANIZATION' | 'IP') =>
            companies.some(
                c => c.canCreateRequisite && c.requisiteType === type,
            );
        if (needs('ORGANIZATION') && !presets.org)
            warnings.push(
                'Шаблона реквизитов «Организация» нет на портале — реквизиты организаций не создаются, ИНН пишется в поле.',
            );
        if (needs('IP') && !presets.ip)
            warnings.push(
                'Шаблона реквизитов «ИП» нет на портале — реквизиты ИП не создаются, ИНН пишется в поле.',
            );
        return presets;
    }
}
