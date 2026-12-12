import {
    BULK_DUPLICATE_VIAS,
    BulkDuplicateMatch,
    BulkDuplicateVia,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';
import { ImportCompanyDuplicates } from '../duplicates/import-duplicates.types';

/** Совпавший контакт портала, через которого нашлась компания. */
export interface ImportMergeContactRef {
    id: number;
    /** ФИО контакта; не прочитали — null. */
    title: string | null;
}

/** Компания портала, в которую можно дописать, и откуда она взялась. */
export interface ImportMergeCandidateRef {
    companyId: number;
    via: BulkDuplicateVia;
    /** Название компании портала; не прочитали — null. */
    title: string | null;
    /** Нашлась как компания совпавшего контакта — этот контакт, иначе null. */
    contact: ImportMergeContactRef | null;
}

/** Куда допишем компанию загрузки при решении «Дописать». */
export interface ImportMergeTarget extends ImportMergeCandidateRef {
    /** Сколько разных компаний портала подходят (выбрана первая). */
    candidates: number;
}

/** Компания с совпадениями для интерфейса: и куда её допишем. */
export interface ImportCompanyDuplicatesView extends ImportCompanyDuplicates {
    /** null — дописать некуда: совпали только контакты без компании. */
    mergeTarget: ImportMergeTarget | null;
}

/**
 * Компании портала из совпадений: сама компания или компания найденного
 * контакта. Порядок — ИНН → телефон → почта → название, внутри признака —
 * как нашлись. Повторы схлопываются (остаётся первое появление).
 */
export function mergeCandidateRefs(
    matches: readonly BulkDuplicateMatch[],
): ImportMergeCandidateRef[] {
    const result: ImportMergeCandidateRef[] = [];
    const seen = new Set<number>();
    const add = (ref: ImportMergeCandidateRef): void => {
        if (seen.has(ref.companyId)) return;
        seen.add(ref.companyId);
        result.push(ref);
    };
    for (const via of BULK_DUPLICATE_VIAS) {
        for (const match of matches) {
            if (match.via !== via) continue;
            if (match.entityType === DuplicateEntityType.COMPANY) {
                add({
                    companyId: match.id,
                    via,
                    title: match.title,
                    contact: null,
                });
                continue;
            }
            const contact = { id: match.id, title: match.title };
            for (const company of match.companies ?? []) {
                add({
                    companyId: company.id,
                    via,
                    title: company.title,
                    contact,
                });
            }
        }
    }
    return result;
}

/**
 * Компания портала, в которую запись допишет компанию загрузки (первая
 * по порядку признаков, как в buildImportWritePlan); null — дописать
 * некуда: совпали только контакты без компании, запись создаст новую.
 */
export function importMergeTarget(
    matches: readonly BulkDuplicateMatch[],
): ImportMergeTarget | null {
    const refs = mergeCandidateRefs(matches);
    const [first] = refs;
    return first ? { ...first, candidates: refs.length } : null;
}

/** Компания с совпадениями → то же плюс цель дописывания. */
export function withMergeTarget(
    company: ImportCompanyDuplicates,
): ImportCompanyDuplicatesView {
    return { ...company, mergeTarget: importMergeTarget(company.matches) };
}
