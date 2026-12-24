import { uniquePhones } from '../normalize/phone-cell.util';
import { ImportRowIssue } from '../shared/issue.types';
import { uniqueStrings } from '../shared/text.util';
import {
    ImportContactDraft,
    NormalizedImportRow,
    RowContactDraft,
} from './import-draft.types';

/** Имя контакта без ФИО (на garant обязательно только Имя). */
export const CONTACT_NO_NAME = '—';
export const CONTACT_FALLBACK_NAME = 'Контакт';

/**
 * Контакты компании: каждая строка с данными специалиста — свой контакт,
 * привязанный к компании. Между строками контакты НЕ склеиваются
 * (решение владельца 11.12.2026: общий мобильный бывает офисным).
 */
export function buildCompanyContacts(
    rows: readonly NormalizedImportRow[],
    companyTitle: string,
): { contacts: ImportContactDraft[]; issues: ImportRowIssue[] } {
    const contacts = rows.flatMap(row =>
        row.contact ? [buildContact(row, row.contact, companyTitle)] : [],
    );
    return { contacts, issues: [] };
}

/** Сумму и конкурента контакт получает от СВОЕЙ строки — своей лицензии. */
function buildContact(
    row: NormalizedImportRow,
    draft: RowContactDraft,
    companyTitle: string,
): ImportContactDraft {
    const { person, position } = draft;
    const phones = uniquePhones([...draft.mobilePhones, ...draft.cityPhones]);
    const emails = uniqueStrings(draft.emails);
    const own = {
        rowNumbers: [row.rowNumber],
        amount: row.amount,
        currency: row.currency,
        competitors: row.competitor ? [row.competitor] : [],
    };

    if (person) {
        return { ...own, ...person, position, phones, emails };
    }
    if (position) {
        return {
            ...own,
            lastName: position,
            name: CONTACT_NO_NAME,
            secondName: null,
            position,
            phones,
            emails,
        };
    }
    return {
        ...own,
        lastName: companyTitle,
        name: CONTACT_FALLBACK_NAME,
        secondName: null,
        position: null,
        phones,
        emails,
    };
}
