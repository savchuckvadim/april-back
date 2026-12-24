import {
    describeLiveFieldType,
    fetchEntityLiveFields,
    IMPORT_FIELD_ENTITY,
    IMPORT_FIELD_TARGET_DEFAULT_CODE,
    IMPORT_FIELD_TARGET_ENTITY,
    IMPORT_FIELD_TARGET_KIND,
    IMPORT_FIELD_TARGET_LABEL,
    IMPORT_FIELD_TARGETS,
    ImportCompanyDraft,
    ImportFieldMapOverride,
    ImportFieldTarget,
    ImportPortalFields,
    ImportRequisitePresets,
    ImportWriteFieldMap,
    isImportFieldCompatible,
    listItemKey,
    LiveCompanyField,
    LiveCompanyFields,
    LivePortalFields,
    portalFieldByCode,
} from '@lib/data-import';
import { ImportWriteBitrix } from './import-batch.sender';
import { competitorPortalItemIds } from './import-competitor-items.util';
import { IMPORT_TARGET_HAS_DATA } from './import-field-map.data';
import { readRequisitePresets } from './import-requisite-presets';

/** Что резолверу нужно от PortalModel (общий контракт — @lib/data-import). */
export type { ImportPortalFields };

export interface ImportPreflight {
    map: ImportWriteFieldMap;
    presets: ImportRequisitePresets;
    warnings: string[];
    /** Значения «Названия списка», которых нет в списке портала. */
    missingListValues: string[];
}

/** Замечание о колонке компании; цель без своего поля — null (молчим). */
function skippedCompanyWarning(
    target: ImportFieldTarget,
    name: string | null,
    field: LiveCompanyField | undefined,
): string | null {
    const label = IMPORT_FIELD_TARGET_LABEL[target];
    if (!name) {
        return IMPORT_FIELD_TARGET_DEFAULT_CODE[target]
            ? `«${label}»: поле не установлено на портале — колонка пропущена.`
            : null;
    }
    return field
        ? `«${label}»: поле ${name} другого типа (${describeLiveFieldType(field)}) — колонка пропущена.`
        : `«${label}»: поля ${name} нет на портале — колонка пропущена.`;
}

/**
 * Preflight загрузки: карта «колонка → поле портала» (переопределение
 * портала → наше поле из PortalModel), сверка с живыми полями компании и
 * контакта (есть ли, подходит ли тип), варианты списков, шаблоны
 * реквизитов. Поле не найдено — колонка пропускается с предупреждением,
 * загрузка не падает. Ничего не пишет. Не @Injectable: инстанс домена
 * приходит снаружи.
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
        const used = new Set(
            IMPORT_FIELD_TARGETS.filter(target =>
                companies.some(IMPORT_TARGET_HAS_DATA[target]),
            ),
        );
        // Поля контакта читаем, только если контактам есть что писать.
        const withContacts = [...used].some(
            target =>
                IMPORT_FIELD_TARGET_ENTITY[target] ===
                IMPORT_FIELD_ENTITY.contact,
        );
        const live = await this.liveFields(withContacts);
        const warnings: string[] = [];
        const lostContact: string[] = [];
        const map: ImportWriteFieldMap = {
            fields: {},
            competitorItemIds: {},
            contactCompetitorItemIds: {},
            listNameItemIds: {},
        };
        for (const target of IMPORT_FIELD_TARGETS) {
            const entity = IMPORT_FIELD_TARGET_ENTITY[target];
            const isContact = entity === IMPORT_FIELD_ENTITY.contact;
            if (isContact && !withContacts) continue;
            const name = override[target] ?? this.ownFieldName(target);
            const kind = IMPORT_FIELD_TARGET_KIND[target];
            const field = name ? live[entity][name] : undefined;
            if (name && field && isImportFieldCompatible(kind, field)) {
                map.fields[target] = { target, fieldName: name, kind };
                continue;
            }
            if (!used.has(target)) continue;
            if (isContact) {
                lostContact.push(IMPORT_FIELD_TARGET_LABEL[target]);
                continue;
            }
            const warning = skippedCompanyWarning(target, name, field);
            if (warning) warnings.push(warning);
        }
        // Одно замечание на все поля контакта: по строке на каждое утонуло бы
        // среди замечаний компании, а данные не теряются — они есть у неё.
        if (lostContact.length)
            warnings.push(
                `Контакты: на портале нет полей — ${lostContact.join(', ')}. У контактов эти данные не запишем, у компании — запишем.`,
            );
        this.fillCompetitorItems(map, live);
        const missingListValues = this.fillListItems(
            map,
            live.company,
            companies,
        );
        const presets = await readRequisitePresets(
            this.bitrix,
            companies,
            warnings,
        );
        return { map, presets, warnings, missingListValues };
    }

    /** Живые поля компании и, если нужно, контакта. */
    private async liveFields(withContacts: boolean): Promise<LivePortalFields> {
        const company = await fetchEntityLiveFields(
            this.bitrix,
            IMPORT_FIELD_ENTITY.company,
        );
        const contact = withContacts
            ? await fetchEntityLiveFields(
                  this.bitrix,
                  IMPORT_FIELD_ENTITY.contact,
              )
            : {};
        return { company, contact };
    }

    private ownFieldName(target: ImportFieldTarget): string | null {
        const code = IMPORT_FIELD_TARGET_DEFAULT_CODE[target];
        const field = code
            ? portalFieldByCode(
                  this.portal,
                  IMPORT_FIELD_TARGET_ENTITY[target],
                  code,
              )
            : undefined;
        return field ? this.portal.getFieldBitrixId(field) : null;
    }

    /** Конкуренты: ID вариантов своего поля у компании и у контакта. */
    private fillCompetitorItems(
        map: ImportWriteFieldMap,
        live: LivePortalFields,
    ): void {
        const { competitors, contactCompetitors } = map.fields;
        if (competitors) {
            map.competitorItemIds = competitorPortalItemIds({
                portal: this.portal,
                entity: IMPORT_FIELD_ENTITY.company,
                fieldName: competitors.fieldName,
                live: live.company,
            });
        }
        if (contactCompetitors) {
            map.contactCompetitorItemIds = competitorPortalItemIds({
                portal: this.portal,
                entity: IMPORT_FIELD_ENTITY.contact,
                fieldName: contactCompetitors.fieldName,
                live: live.contact,
            });
        }
    }

    private fillListItems(
        map: ImportWriteFieldMap,
        live: LiveCompanyFields,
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
}
