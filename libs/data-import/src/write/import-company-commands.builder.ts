import { BitrixOwnerTypeId } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import {
    APRIL_IMPORT_ORIGIN,
    buildImportOriginId,
} from '@lib/portal-lib/pbx-duplicate/bulk/import-origin.const';
import { TypeIdAddress } from '@lib/rq-lib/types/type-id-address.enum';
import {
    ImportCompanyDraft,
    ImportContactDraft,
} from '../group/import-draft.types';
import { buildCompanyFieldValues } from './import-company-fields.builder';
import {
    batchRef,
    batchSafeValue,
    isEmptyBitrixValue,
    stringList,
    toEmailMultiField,
    toPhoneMultiField,
} from './import-bitrix-values.util';
import {
    IMPORT_COMPANY_ACTION,
    ImportCompanyCreated,
    ImportCompanyPlan,
    ImportExistingCompany,
    ImportRequisitePresets,
    ImportWriteCommand,
    ImportWriteFieldMap,
} from './import-write.types';

export interface ImportCompanyCommandsInput {
    company: ImportCompanyDraft;
    plan: ImportCompanyPlan;
    importId: string;
    map: ImportWriteFieldMap;
    presets: ImportRequisitePresets;
    /** Компания портала для merge (прочитана перед пачкой). */
    existing: ImportExistingCompany | null;
    /** Уже созданное этой компанией (продолжение, пачка в полёте). */
    created: ImportCompanyCreated;
    /** Сколько команд влезает в группу; лишние контакты — следующей пачкой. */
    maxCommands: number;
}

export interface ImportCompanyCommands {
    commands: ImportWriteCommand[];
    /** Контакты, не влезшие в группу: идут позже с настоящим ID компании. */
    deferredContacts: ImportContactDraft[];
    warnings: string[];
}

/** Метка загрузки в полях сущности. */
const origin = (importId: string, row: number) => ({
    ORIGINATOR_ID: APRIL_IMPORT_ORIGIN.originatorId,
    ORIGIN_ID: buildImportOriginId(importId, row),
});

/** ORIGIN_ID компании — по первой строке файла. */
export const companyOriginId = (
    importId: string,
    company: ImportCompanyDraft,
) => buildImportOriginId(importId, company.rowNumbers[0]);

/**
 * Одна компания загрузки → группа batch-команд: компания (или дописывание
 * пустых полей), реквизит с юр. адресом, контакты. Ссылки `$result[…]`
 * только целым значением и только внутри группы — группа уходит одной
 * пачкой (ai/rules/bitrix-batch-grouping.md).
 */
export function buildCompanyCommands(
    input: ImportCompanyCommandsInput,
): ImportCompanyCommands {
    const { company, plan, created } = input;
    if (plan.action === IMPORT_COMPANY_ACTION.skip) {
        return { commands: [], deferredContacts: [], warnings: [] };
    }
    const fields = buildCompanyFieldValues(company, input.map);
    const warnings = [...fields.warnings];
    const commands: ImportWriteCommand[] = [];
    let companyRef: string | number;
    let responsibleId: number | null;

    if (plan.action === IMPORT_COMPANY_ACTION.merge) {
        const existing = input.existing;
        if (!existing) {
            return {
                commands: [],
                deferredContacts: [],
                warnings: [
                    `Компания портала ${plan.targetCompanyId ?? ''} для дописывания не найдена.`,
                ],
            };
        }
        companyRef = existing.id;
        responsibleId = existing.assignedById ?? plan.responsibleId;
        const update = emptyOnly(company, fields.values, existing, input.map);
        if (Object.keys(update).length) {
            commands.push({
                cmd: `u${plan.index}`,
                method: 'crm.company.update',
                params: {
                    id: existing.id,
                    fields: batchSafeValue(update),
                    params: { REGISTER_SONET_EVENT: 'N' },
                },
                role: 'update',
            });
        }
    } else if (created.companyId) {
        companyRef = created.companyId;
        responsibleId = plan.responsibleId;
    } else {
        const cmd = `c${plan.index}`;
        companyRef = batchRef(cmd);
        responsibleId = plan.responsibleId;
        commands.push({
            cmd,
            method: 'crm.company.add',
            params: {
                fields: batchSafeValue({
                    TITLE: company.title,
                    ...(responsibleId ? { ASSIGNED_BY_ID: responsibleId } : {}),
                    ...(company.phones.length
                        ? { PHONE: toPhoneMultiField(company.phones) }
                        : {}),
                    ...(company.emails.length
                        ? { EMAIL: toEmailMultiField(company.emails) }
                        : {}),
                    ...(company.comment ? { COMMENTS: company.comment } : {}),
                    ...fields.values,
                    ...origin(input.importId, company.rowNumbers[0]),
                }),
                params: { REGISTER_SONET_EVENT: 'N' },
            },
            role: 'company',
        });
    }

    if (plan.action === IMPORT_COMPANY_ACTION.create && !created.requisiteId) {
        commands.push(...requisiteCommands(input, companyRef, warnings));
    }

    const pending = company.contacts.filter(
        contact => !created.contactIds[contact.rowNumbers[0]],
    );
    const room = Math.max(0, input.maxCommands - commands.length);
    const now = pending.slice(0, room);
    for (const contact of now) {
        commands.push(
            contactCommand(
                input.importId,
                plan.index,
                contact,
                companyRef,
                responsibleId,
            ),
        );
    }
    return { commands, deferredContacts: pending.slice(room), warnings };
}

/** Контакт компании: имя обязательно (в черновике оно уже есть). */
export function contactCommand(
    importId: string,
    index: number,
    contact: ImportContactDraft,
    companyRef: string | number,
    responsibleId: number | null,
): ImportWriteCommand {
    const row = contact.rowNumbers[0];
    return {
        cmd: `k${index}_${row}`,
        method: 'crm.contact.add',
        params: {
            fields: batchSafeValue({
                NAME: contact.name,
                ...(contact.lastName ? { LAST_NAME: contact.lastName } : {}),
                ...(contact.secondName
                    ? { SECOND_NAME: contact.secondName }
                    : {}),
                ...(contact.position ? { POST: contact.position } : {}),
                ...(contact.phones.length
                    ? { PHONE: toPhoneMultiField(contact.phones) }
                    : {}),
                ...(contact.emails.length
                    ? { EMAIL: toEmailMultiField(contact.emails) }
                    : {}),
                COMPANY_ID: companyRef,
                ...(responsibleId ? { ASSIGNED_BY_ID: responsibleId } : {}),
                ...origin(importId, row),
            }),
            params: { REGISTER_SONET_EVENT: 'N' },
        },
        role: 'contact',
        rowNumber: row,
    };
}

function requisiteCommands(
    input: ImportCompanyCommandsInput,
    companyRef: string | number,
    warnings: string[],
): ImportWriteCommand[] {
    const { company, plan, presets } = input;
    if (!company.canCreateRequisite || !company.inn) return [];
    const isIp = company.requisiteType === 'IP';
    const presetId = isIp ? presets.ip : presets.org;
    if (!presetId) {
        warnings.push(
            `Реквизит не создан: на портале нет шаблона «${isIp ? 'ИП' : 'Организация'}». ИНН записан в поле компании.`,
        );
        return [];
    }
    const cmd = `r${plan.index}`;
    const person = isIp ? company.ipPerson : null;
    const commands: ImportWriteCommand[] = [
        {
            cmd,
            method: 'crm.requisite.add',
            params: {
                fields: batchSafeValue({
                    ENTITY_TYPE_ID: BitrixOwnerTypeId.COMPANY,
                    ENTITY_ID: companyRef,
                    PRESET_ID: presetId,
                    NAME: company.title,
                    RQ_INN: company.inn,
                    ...(isIp
                        ? {
                              ...(person?.lastName
                                  ? { RQ_LAST_NAME: person.lastName }
                                  : {}),
                              ...(person ? { RQ_FIRST_NAME: person.name } : {}),
                              ...(person?.secondName
                                  ? { RQ_SECOND_NAME: person.secondName }
                                  : {}),
                          }
                        : { RQ_COMPANY_NAME: company.title }),
                    XML_ID: companyOriginId(input.importId, company),
                    ORIGINATOR_ID: APRIL_IMPORT_ORIGIN.originatorId,
                }),
            },
            role: 'requisite',
        },
    ];
    if (company.legalAddress) {
        commands.push({
            cmd: `a${plan.index}`,
            method: 'crm.address.add',
            params: {
                fields: batchSafeValue({
                    TYPE_ID: TypeIdAddress.LEGAL,
                    ENTITY_TYPE_ID: BitrixOwnerTypeId.REQUISITE,
                    ENTITY_ID: batchRef(cmd),
                    ADDRESS_1: company.legalAddress,
                }),
            },
            role: 'address',
        });
    }
    return commands;
}

/**
 * Дописывание: только пустые поля компании портала. «ИНН все связанные» —
 * объединением (правило libs/portal-lib/pbx/inn: пул — варианты, их не
 * теряем); ИНН — только в пустое.
 */
function emptyOnly(
    company: ImportCompanyDraft,
    values: Record<string, unknown>,
    existing: ImportExistingCompany,
    map: ImportWriteFieldMap,
): Record<string, unknown> {
    const update: Record<string, unknown> = {};
    const poolName = map.fields.innPool?.fieldName;
    for (const [name, value] of Object.entries(values)) {
        const current = existing.values[name];
        if (name === poolName) {
            const pool = stringList(current);
            const next = [...new Set([...pool, ...stringList(value)])];
            if (next.length > pool.length) update[name] = next;
            continue;
        }
        if (isEmptyBitrixValue(current)) update[name] = value;
    }
    if (company.phones.length && isEmptyBitrixValue(existing.values.PHONE)) {
        update.PHONE = toPhoneMultiField(company.phones);
    }
    if (company.emails.length && isEmptyBitrixValue(existing.values.EMAIL)) {
        update.EMAIL = toEmailMultiField(company.emails);
    }
    if (company.comment && isEmptyBitrixValue(existing.values.COMMENTS)) {
        update.COMMENTS = company.comment;
    }
    return update;
}
