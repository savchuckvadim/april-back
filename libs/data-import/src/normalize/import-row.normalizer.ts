import { matchCompetitor } from '../competitor/competitor-match.util';
import {
    NormalizedImportRow,
    RowContactDraft,
} from '../group/import-draft.types';
import { ParsedImportRow } from '../parse/import-file.parser';
import { RowIssueCollector } from '../shared/issue.types';
import { cleanOrNull } from '../shared/text.util';
import { parseEmailCell } from './email-cell.util';
import { parseInn } from './inn.util';
import {
    DEFAULT_IMPORT_CURRENCY,
    AMOUNT_PARSE,
    parseAmountFlexible,
    parseCurrency,
} from './money.util';
import {
    PersonNameResult,
    formatPersonName,
    parseIpName,
    parsePersonName,
} from './person-name.util';
import {
    ParsedPhone,
    PhoneCellResult,
    parsePhoneCell,
} from './phone-cell.util';

/**
 * Одна строка файла → нормализованная строка + замечания.
 * Строка не теряется из-за плохого ИНН, телефона или суммы: плохое значение
 * уходит в замечание, остальное загружается. Ошибка, из-за которой строку
 * не загрузить, одна — нет названия.
 */
export function normalizeImportRow(row: ParsedImportRow): NormalizedImportRow {
    const v = row.values;
    const issues = new RowIssueCollector(row.rowNumber);
    const title = cleanOrNull(v.title);
    if (!title) issues.error('Нет названия компании — строку не загрузим.');

    const inn = parseInnCell(v.inn, issues);
    const ipPerson =
        inn.requisiteType === 'IP' ? ipPersonOf(title, issues) : null;

    const phoneNotes: string[] = [];
    const phones = (raw: string, label: string): ParsedPhone[] => {
        const result = parsePhoneCell(raw);
        reportPhones(result, label, issues);
        phoneNotes.push(...result.notes);
        return result.phones;
    };
    const emails = (raw: string, label: string): string[] => {
        const result = parseEmailCell(raw);
        for (const bad of result.invalid) {
            issues.warning(
                `${label}: «${bad}» не похоже на адрес почты — не загрузим.`,
            );
        }
        return result.emails;
    };

    const companyPhones = phones(v.companyPhone, 'Номер компании');
    const companyEmails = emails(v.companyEmail, 'Почта компании');
    const contact = contactOf({
        person: personOf(v.fullName, issues),
        position: cleanOrNull(v.position),
        mobilePhones: phones(v.specialistMobilePhone, 'Мобильный специалиста'),
        cityPhones: phones(v.specialistCityPhone, 'Городской специалиста'),
        emails: emails(v.specialistEmail, 'Почта специалиста'),
    });

    const competitorRaw = cleanOrNull(v.competitor);
    return {
        rowNumber: row.rowNumber,
        title,
        inn: inn.inn,
        requisiteType: inn.requisiteType,
        ipPerson,
        region: cleanOrNull(v.region),
        legalAddress: cleanOrNull(v.legalAddress),
        source: cleanOrNull(v.source),
        segment: cleanOrNull(v.segment),
        listName: cleanOrNull(v.listName),
        comment: cleanOrNull(v.comment),
        ...moneyOf(v.amount, v.currency, issues),
        competitor: competitorRaw ? matchCompetitor(competitorRaw) : null,
        companyPhones,
        companyEmails,
        phoneNotes,
        contact,
        issues: issues.issues,
    };
}

function parseInnCell(raw: string, issues: RowIssueCollector) {
    const result = parseInn(raw);
    if (result.kind === 'valid') {
        if (result.padded) {
            issues.warning(
                `ИНН дополнен ведущим нулём: ${result.inn} (Excel хранил его числом).`,
            );
        }
        return { inn: result.inn, requisiteType: result.requisiteType };
    }
    if (result.kind === 'invalid') {
        issues.error(
            `ИНН «${result.raw}» неверный: ${result.reason}. Компанию загрузим без ИНН и реквизита, склеим по названию.`,
        );
    }
    return { inn: null, requisiteType: null };
}

function ipPersonOf(title: string | null, issues: RowIssueCollector) {
    const result = parseIpName(title);
    warnOrder(result, 'ФИО ИП в названии', issues);
    return result?.person ?? null;
}

function personOf(raw: string, issues: RowIssueCollector) {
    const result = parsePersonName(raw);
    warnOrder(result, 'ФИО специалиста', issues);
    return result?.person ?? null;
}

function warnOrder(
    result: PersonNameResult | null,
    label: string,
    issues: RowIssueCollector,
): void {
    if (!result?.suspiciousOrder) return;
    issues.warning(
        `${label} «${formatPersonName(result.person)}» похоже записано как «Имя Отчество Фамилия» — ` +
            'загрузим как «Фамилия Имя Отчество», проверьте.',
    );
}

function reportPhones(
    result: PhoneCellResult,
    label: string,
    issues: RowIssueCollector,
): void {
    for (const bad of result.invalid) {
        issues.warning(
            `${label}: в «${bad}» не нашли полного номера — не загрузим.`,
        );
    }
}

function contactOf(draft: RowContactDraft): RowContactDraft | null {
    const empty =
        !draft.person &&
        !draft.position &&
        !draft.mobilePhones.length &&
        !draft.cityPhones.length &&
        !draft.emails.length;
    return empty ? null : draft;
}

function moneyOf(
    rawAmount: string,
    rawCurrency: string,
    issues: RowIssueCollector,
) {
    const parsed = parseAmountFlexible(rawAmount);
    if (parsed.status === AMOUNT_PARSE.cleaned) {
        issues.warning(
            `Сумма «${rawAmount}» — лишние знаки убрали, загрузим ${parsed.value}. Проверьте.`,
        );
    }
    if (parsed.status === AMOUNT_PARSE.ambiguous) {
        issues.warning(
            `Сумма «${rawAmount}»: в ячейке несколько чисел — не загрузим.`,
        );
    }
    if (parsed.status === AMOUNT_PARSE.nonNumeric) {
        issues.warning(
            `Сумма «${rawAmount}» не похожа на число — не загрузим.`,
        );
    }
    const amount = parsed.value;
    let currency = parseCurrency(rawCurrency);
    if (!currency) {
        issues.warning(
            `Валюта «${rawCurrency}» не распознана — будет ${DEFAULT_IMPORT_CURRENCY}.`,
        );
        currency = DEFAULT_IMPORT_CURRENCY;
    }
    return { amount, currency };
}
