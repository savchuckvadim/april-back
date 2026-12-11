import {
    BULK_DUPLICATE_VIAS,
    BulkDuplicateMatch,
    BulkDuplicateQuery,
    BulkDuplicateResult,
    BulkDuplicateVia,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { ImportCompanyDraft } from '../group/import-draft.types';
import { ParsedPhone } from '../normalize/phone-cell.util';
import { uniqueStrings } from '../shared/text.util';
import {
    ImportCompanyDuplicates,
    ImportDuplicatesReport,
} from './import-duplicates.types';

/** Номер цифрами с кодом страны — так его находит findbycomm. */
const phoneDigits = (phone: ParsedPhone): string =>
    phone.value.replace(/\D/g, '');

/**
 * Компании импорта → значения для массовой проверки дублей. Телефоны и
 * почты — и компании, и её контактов: контакт-дубль тоже сигнал, что клиент
 * уже есть на портале. Ключ — groupKey компании.
 */
export function buildDuplicateQueries(
    companies: readonly ImportCompanyDraft[],
): BulkDuplicateQuery[] {
    return companies.map(company => {
        const contacts = company.contacts;
        return {
            key: company.groupKey,
            inns: company.inn ? [company.inn] : [],
            phones: uniqueStrings([
                ...company.phones.map(phoneDigits),
                ...contacts.flatMap(c => c.phones.map(phoneDigits)),
            ]),
            emails: uniqueStrings(
                [...company.emails, ...contacts.flatMap(c => c.emails)].map(
                    email => email.toLowerCase(),
                ),
            ),
            titles: company.title ? [company.title] : [],
        };
    });
}

/** Сущность (или компания контакта) создана нашим импортом — какой загрузкой. */
function importOf(match: BulkDuplicateMatch): string | undefined {
    return (
        match.createdByImport ??
        match.companies?.find(company => company.createdByImport)
            ?.createdByImport
    );
}

/** Результат проверки → сводка и список совпадений по компаниям. */
export function buildImportDuplicatesReport(
    companies: readonly ImportCompanyDraft[],
    result: BulkDuplicateResult,
): ImportDuplicatesReport {
    const byKey = new Map(result.results.map(item => [item.key, item.matches]));
    const byVia = Object.fromEntries(
        BULK_DUPLICATE_VIAS.map(via => [via, 0]),
    ) as Record<BulkDuplicateVia, number>;
    const imports = new Map<string, number>();
    const withMatches: ImportCompanyDuplicates[] = [];
    let matchesTotal = 0;
    let fromImportCompanies = 0;
    let fromImportMatches = 0;

    for (const company of companies) {
        const matches = byKey.get(company.groupKey) ?? [];
        if (!matches.length) continue;
        withMatches.push({
            groupKey: company.groupKey,
            rowNumbers: company.rowNumbers,
            title: company.title,
            inn: company.inn,
            matches,
        });
        matchesTotal += matches.length;
        for (const via of new Set(matches.map(match => match.via))) {
            byVia[via] += 1;
        }
        let ours = false;
        for (const match of matches) {
            const importId = importOf(match);
            if (!importId) continue;
            ours = true;
            fromImportMatches += 1;
            imports.set(importId, (imports.get(importId) ?? 0) + 1);
        }
        if (ours) fromImportCompanies += 1;
    }

    return {
        summary: {
            companies: companies.length,
            newCompanies: companies.length - withMatches.length,
            withMatches: withMatches.length,
            byVia,
            matches: matchesTotal,
            fromImports: {
                companies: fromImportCompanies,
                matches: fromImportMatches,
                imports: [...imports]
                    .map(([importId, matches]) => ({ importId, matches }))
                    .sort((a, b) => b.matches - a.matches),
            },
            commands: result.stats.commands,
            requests: result.stats.requests,
            durationMs: result.stats.durationMs,
            warnings: result.warnings,
        },
        companies: withMatches,
    };
}
