import { CompetitorMatch } from '../competitor/competitor-match.util';
import { ImportCurrency } from '../normalize/money.util';
import { ImportRequisiteType } from '../normalize/inn.util';
import { PersonName } from '../normalize/person-name.util';
import { ParsedPhone } from '../normalize/phone-cell.util';
import { ImportRowIssue } from '../shared/issue.types';

/** Контакт одной строки до склейки. */
export interface RowContactDraft {
    person: PersonName | null;
    position: string | null;
    mobilePhones: ParsedPhone[];
    cityPhones: ParsedPhone[];
    emails: string[];
}

/** Строка файла после нормализации: всё разобрано, ничего не склеено. */
export interface NormalizedImportRow {
    rowNumber: number;
    /** Название как в файле (очищенное); null — строка не годится. */
    title: string | null;
    inn: string | null;
    requisiteType: ImportRequisiteType | null;
    ipPerson: PersonName | null;
    region: string | null;
    legalAddress: string | null;
    source: string | null;
    segment: string | null;
    listName: string | null;
    comment: string | null;
    amount: number | null;
    currency: ImportCurrency;
    competitor: CompetitorMatch | null;
    companyPhones: ParsedPhone[];
    companyEmails: string[];
    /** Приписки к номерам — уходят в комментарий компании. */
    phoneNotes: string[];
    contact: RowContactDraft | null;
    issues: ImportRowIssue[];
}

/** Контакт после склейки строк одной компании. */
export interface ImportContactDraft {
    /** Строки файла, из которых собран контакт. */
    rowNumbers: number[];
    lastName: string | null;
    name: string;
    secondName: string | null;
    position: string | null;
    phones: ParsedPhone[];
    emails: string[];
    /**
     * Сколько платят по лицензии этого человека (своя строка файла). У
     * разборов, загруженных до 24.12.2026, поля нет (живут в Redis 7 дней).
     */
    amount?: number | null;
    currency?: ImportCurrency;
    /** Конкурент своей строки; разбор до 24.12.2026 — поля нет. */
    competitors?: CompetitorMatch[];
}

/** Компания после склейки строк. */
export interface ImportCompanyDraft {
    /** Ключ склейки: `inn:<ИНН>` или `title:<название>`. */
    groupKey: string;
    rowNumbers: number[];
    title: string;
    inn: string | null;
    requisiteType: ImportRequisiteType | null;
    /** Реквизит создаётся при валидном ИНН; юр. адрес — если есть (решение владельца 11.12.2026). */
    canCreateRequisite: boolean;
    ipPerson: PersonName | null;
    region: string | null;
    legalAddress: string | null;
    source: string | null;
    segment: string | null;
    listName: string | null;
    /** Сумма всех строк компании (решение владельца 24.12.2026). */
    amount: number | null;
    currency: ImportCurrency;
    /** Конкуренты всех строк, без повторов исходного текста. */
    competitors: CompetitorMatch[];
    comment: string | null;
    phones: ParsedPhone[];
    emails: string[];
    contacts: ImportContactDraft[];
}
