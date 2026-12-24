import { ImportCurrency } from '../normalize/money.util';
import { formatPersonName } from '../normalize/person-name.util';
import { uniqueStrings } from '../shared/text.util';
import { formatAmountNumber } from './amount-format.util';
import { NormalizedImportRow, RowContactDraft } from './import-draft.types';

const CURRENCY_SIGNS: Readonly<Record<ImportCurrency, string>> = {
    RUB: '₽',
    USD: '$',
    EUR: '€',
    KZT: '₸',
    BYN: 'бел. руб.',
};

const PARTS_SEPARATOR = ' — ';

/**
 * Строки комментария «кто — каким конкурентом пользуется — сколько
 * платит»: в полях компании конкуренты и сумма сведены вместе, и связь
 * «человек → лицензия» без этого теряется. При одной разной строке не
 * нужны — всё и так в полях компании.
 */
export function competitorCommentLines(
    rows: readonly NormalizedImportRow[],
): string[] {
    const lines = uniqueStrings(rows.flatMap(row => commentLine(row) ?? []));
    return lines.length < 2 ? [] : lines;
}

function commentLine(row: NormalizedImportRow): string | null {
    if (!row.competitor) return null;
    const amount =
        row.amount === null
            ? null
            : `${formatAmountNumber(row.amount)} ${CURRENCY_SIGNS[row.currency]}`;
    return [contactLabel(row.contact), row.competitor.raw, amount]
        .filter(Boolean)
        .join(PARTS_SEPARATOR);
}

/** «Должность ФИО»; без обоих — первый телефон или почта. */
function contactLabel(contact: RowContactDraft | null): string {
    if (!contact) return '';
    const { position, person, mobilePhones, cityPhones, emails } = contact;
    const named = [position, person ? formatPersonName(person) : null]
        .filter(Boolean)
        .join(' ');
    const phone = [...mobilePhones, ...cityPhones][0]?.value;
    return named || (phone ?? emails[0] ?? '');
}
