import { ImportCompanyDraft, ImportRequisitePresets } from '@lib/data-import';
import { ImportWriteBitrix } from './import-batch.sender';

/** XML_ID штатных шаблонов реквизитов (РФ). */
export const REQUISITE_PRESET_XML_ID = {
    org: '#CRM_REQUISITE_PRESET_DEF_RU_COMPANY#',
    ip: '#CRM_REQUISITE_PRESET_DEF_RU_INDIVIDUAL#',
} as const;

/**
 * Шаблоны реквизитов портала; нужного этой загрузке нет — замечание в
 * `warnings`.
 */
export async function readRequisitePresets(
    bitrix: ImportWriteBitrix,
    companies: readonly ImportCompanyDraft[],
    warnings: string[],
): Promise<ImportRequisitePresets> {
    const response = (await bitrix.api.call('crm.requisite.preset.list', {
        select: ['ID', 'XML_ID', 'ACTIVE'],
    })) as { result?: { ID?: string; XML_ID?: string; ACTIVE?: string }[] };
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
        companies.some(c => c.canCreateRequisite && c.requisiteType === type);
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
