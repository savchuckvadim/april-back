import {
    BulkDuplicateMatch,
    BulkDuplicateVia,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { ImportCompanyDuplicates } from '../duplicates/import-duplicates.types';
import { ImportCompanyDraft } from '../group/import-draft.types';
import { mergeCandidateRefs } from './import-merge-target.util';
import {
    IMPORT_COMPANY_ACTION,
    ImportCompanyAction,
    ImportCompanyPlan,
} from './import-write.types';

/** Действия по умолчанию для групп компаний и точечные. */
export interface ImportActionChoice {
    /** Компании без совпадений с порталом: создать (по умолчанию) или пропустить. */
    newCompanies: ImportCompanyAction;
    /** Нашлась компания портала: дописать (по умолчанию), создать рядом или пропустить. */
    matchedCompanies: ImportCompanyAction;
    /** Точечно по ключу компании загрузки. */
    overrides: Readonly<Record<string, ImportCompanyAction>>;
}

export const DEFAULT_IMPORT_ACTION_CHOICE: ImportActionChoice = {
    newCompanies: IMPORT_COMPANY_ACTION.create,
    matchedCompanies: IMPORT_COMPANY_ACTION.merge,
    overrides: {},
};

const VIA_LABEL: Record<BulkDuplicateVia, string> = {
    inn: 'ИНН',
    phone: 'телефону',
    email: 'почте',
    title: 'названию',
};

/** Компания портала-кандидат для merge и признак, по которому нашлась. */
export interface ImportMergeCandidate {
    companyId: number;
    via: BulkDuplicateVia;
}

/**
 * Компании портала из совпадений: сама компания или компания найденного
 * контакта. Порядок — ИНН → телефон → почта → название, внутри признака —
 * как нашлись. Повторы схлопываются. Тот же порядок видит интерфейс
 * (importMergeTarget): «допишем в …» показывает ровно эту компанию.
 */
export function mergeCandidates(
    matches: readonly BulkDuplicateMatch[],
): ImportMergeCandidate[] {
    return mergeCandidateRefs(matches).map(({ companyId, via }) => ({
        companyId,
        via,
    }));
}

/**
 * Компании загрузки → решения: действие, ответственный, компания для
 * дописывания. Ответственные новых компаний — поровну, по кругу в порядке
 * файла; у merge ответственного компании портала не меняем. Чистая и
 * детерминированная: продолжение строит тот же план.
 */
export function buildImportWritePlan(input: {
    companies: readonly ImportCompanyDraft[];
    duplicates: readonly ImportCompanyDuplicates[];
    choice: ImportActionChoice;
    responsibleIds: readonly number[];
}): ImportCompanyPlan[] {
    const matchesByKey = new Map(
        input.duplicates.map(item => [item.groupKey, item.matches]),
    );
    let turn = 0;
    return input.companies.map((company, index) => {
        const candidates = mergeCandidates(
            matchesByKey.get(company.groupKey) ?? [],
        );
        const warnings: string[] = [];
        const wanted =
            input.choice.overrides[company.groupKey] ??
            (candidates.length
                ? input.choice.matchedCompanies
                : input.choice.newCompanies);
        let action = wanted;
        let targetCompanyId: number | null = null;
        if (action === IMPORT_COMPANY_ACTION.merge) {
            const [first] = candidates;
            if (!first) {
                action = IMPORT_COMPANY_ACTION.create;
                warnings.push(
                    'Дописать не во что: компания на портале не найдена — будет создана.',
                );
            } else {
                targetCompanyId = first.companyId;
                if (candidates.length > 1) {
                    warnings.push(
                        `Совпало компаний портала: ${candidates.length} (${candidates
                            .map(c => c.companyId)
                            .join(
                                ', ',
                            )}). Дописываем в ${first.companyId} — найдена по ${VIA_LABEL[first.via]}.`,
                    );
                }
            }
        }
        const responsibleId =
            action === IMPORT_COMPANY_ACTION.create &&
            input.responsibleIds.length
                ? input.responsibleIds[turn++ % input.responsibleIds.length]
                : null;
        return {
            groupKey: company.groupKey,
            index,
            action,
            responsibleId,
            targetCompanyId,
            warnings,
        };
    });
}
