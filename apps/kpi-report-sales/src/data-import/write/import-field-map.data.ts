import {
    ImportCompanyDraft,
    ImportContactDraft,
    ImportFieldTarget,
} from '@lib/data-import';

/** Есть ли такие данные хоть у одного контакта компании. */
const someContact = (
    company: ImportCompanyDraft,
    has: (contact: ImportContactDraft) => boolean,
): boolean => company.contacts.some(has);

const hasCompetitors = (contact: ImportContactDraft): boolean =>
    !!contact.competitors?.length;

/**
 * Есть ли у компаний загрузки данные для цели: о поле, которое этой
 * загрузке не нужно, preflight не предупреждает.
 */
export const IMPORT_TARGET_HAS_DATA: Record<
    ImportFieldTarget,
    (company: ImportCompanyDraft) => boolean
> = {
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
    // У разборов до 24.12.2026 этих данных у контакта нет.
    contactAmount: c =>
        someContact(c, x => x.amount !== null && x.amount !== undefined),
    contactCompetitors: c => someContact(c, hasCompetitors),
    contactCompetitorKit: c =>
        someContact(c, x => !!x.competitors?.some(m => !!m.kit)),
    contactCompetitorRaw: c => someContact(c, hasCompetitors),
};
