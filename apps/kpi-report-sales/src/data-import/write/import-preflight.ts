import { ImportCompanyDraft, ImportFieldMapOverride } from '@lib/data-import';
import { ImportWriteBitrix } from './import-batch.sender';
import {
    ImportFieldMapResolver,
    ImportPortalFields,
    ImportPreflight,
} from './import-field-map.resolver';
import { ImportListVariantWriter } from './import-list-variant.writer';

export interface ImportPreflightInput {
    bitrix: ImportWriteBitrix;
    portal: ImportPortalFields;
    override: { override: ImportFieldMapOverride; warnings: string[] };
    companies: readonly ImportCompanyDraft[];
    /** Добавлять недостающие варианты списка (только воркер записи). */
    addListVariants: boolean;
}

/**
 * Preflight загрузки: карта полей, сверенная с порталом, шаблоны
 * реквизитов и все предупреждения одним списком. Ручка запуска зовёт его
 * без записи (показать, что пропустится), воркер — с добавлением вариантов
 * списка перед первой пачкой.
 */
export async function runImportPreflight(
    input: ImportPreflightInput,
): Promise<ImportPreflight> {
    const preflight = await new ImportFieldMapResolver(
        input.bitrix,
        input.portal,
    ).resolve(input.override.override, input.companies);
    const warnings = [...input.override.warnings, ...preflight.warnings];
    const missing = preflight.missingListValues;
    if (missing.length && input.addListVariants) {
        const added = await new ImportListVariantWriter(
            input.bitrix,
        ).addMissing(preflight.map, missing);
        warnings.push(...added.warnings);
        if (added.added.length) {
            warnings.push(
                `В список «Название списка» добавлены варианты: ${added.added.join(', ')}.`,
            );
        }
    } else if (missing.length) {
        warnings.push(
            `В списке «Название списка» нет вариантов: ${missing.join(', ')} — при записи они будут добавлены (если портал позволит), иначе значение запишется только строкой.`,
        );
    }
    return { ...preflight, warnings };
}
