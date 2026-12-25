import {
    DEFAULT_IMPORT_CURRENCY,
    ImportCurrency,
} from '../normalize/money.util';
import { ImportRowIssue } from '../shared/issue.types';
import { formatAmountNumber } from './amount-format.util';
import { NormalizedImportRow } from './import-draft.types';

export interface CompanyAmountResult {
    amount: number | null;
    currency: ImportCurrency;
    issues: ImportRowIssue[];
}

type AmountRow = NormalizedImportRow & { amount: number };

/**
 * Сумма компании — сумма всех её строк (решение владельца 24.12.2026):
 * выгрузка идёт по лицензиям, и у компании их бывает несколько.
 *
 * Валюта — первой строки с суммой; другие валюты не складываем: курса у
 * нас нет. Строка без конкурента с той же суммой, что у другой строки, —
 * это обычная таблица «компания + несколько контактов», где сумма компании
 * повторена; второй раз её не складываем. Поэтому сначала считаются строки с
 * конкурентом: итог не должен зависеть от порядка строк в файле.
 */
export function sumCompanyAmount(
    rows: readonly NormalizedImportRow[],
): CompanyAmountResult {
    const priced = rows.filter((row): row is AmountRow => row.amount !== null);
    const currency =
        priced[0]?.currency ?? rows[0]?.currency ?? DEFAULT_IMPORT_CURRENCY;
    const issues: ImportRowIssue[] = [];
    const warn = (row: AmountRow, message: string) =>
        issues.push({ rowNumber: row.rowNumber, level: 'warning', message });
    const counted: AmountRow[] = [];
    let total = 0;

    const licencesFirst = [
        ...priced.filter(row => row.competitor),
        ...priced.filter(row => !row.competitor),
    ];
    for (const row of licencesFirst) {
        if (row.currency !== currency) {
            warn(
                row,
                `Сумма ${formatAmountNumber(row.amount)} ${row.currency} — в другой валюте, в сумму компании не вошла${row.contact ? '; у контакта запишем' : ''}.`,
            );
            continue;
        }
        const twin = findTwin(counted, row);
        if (twin && !row.competitor) {
            warn(
                row,
                `Сумма та же, что в строке ${twin.rowNumber}, а конкурента в строке нет — второй раз не сложили.`,
            );
            continue;
        }
        if (twin) {
            warn(
                row,
                `Конкурент и сумма те же, что в строке ${twin.rowNumber}, — сложили обе. Если это одна подписка, уберите лишнюю строку из файла.`,
            );
        }
        counted.push(row);
        total += row.amount;
    }

    return {
        amount: priced.length ? Math.round(total * 100) / 100 : null,
        currency,
        issues: issues.sort((a, b) => a.rowNumber - b.rowNumber),
    };
}

/**
 * Уже учтённая строка с той же суммой: для строки с конкурентом — ещё и с
 * тем же его текстом, для строки без конкурента — любая.
 */
function findTwin(
    counted: readonly AmountRow[],
    row: AmountRow,
): AmountRow | undefined {
    const raw = row.competitor?.raw.toLowerCase();
    return counted.find(
        other =>
            other.amount === row.amount &&
            (raw === undefined || other.competitor?.raw.toLowerCase() === raw),
    );
}
