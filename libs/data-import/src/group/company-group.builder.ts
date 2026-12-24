import { CompetitorMatch } from '../competitor/competitor-match.util';
import { uniquePhones } from '../normalize/phone-cell.util';
import { ImportRowIssue } from '../shared/issue.types';
import { titleKey, uniqueStrings } from '../shared/text.util';
import { sumCompanyAmount } from './company-amount.util';
import { competitorCommentLines } from './competitor-comment.util';
import { buildCompanyContacts } from './contact-merge.util';
import { ImportCompanyDraft, NormalizedImportRow } from './import-draft.types';
import { ScalarRowKey, pickFirst } from './pick-first.util';

export interface CompanyGroupResult {
    companies: ImportCompanyDraft[];
    issues: ImportRowIssue[];
}

/**
 * Склейка строк в компании: по валидному ИНН, без ИНН — по точному
 * названию (регистр и лишние пробелы не важны). Строка без ИНН с тем же
 * названием, что у ровно одной компании с ИНН, присоединяется к ней.
 * Строки без названия сюда не попадают (у них ошибка строки).
 * Порядок компаний — по первой строке.
 */
export function groupImportRows(
    rows: readonly NormalizedImportRow[],
): CompanyGroupResult {
    const groups = new Map<string, NormalizedImportRow[]>();
    const add = (key: string, row: NormalizedImportRow) =>
        groups.set(key, [...(groups.get(key) ?? []), row]);

    const titled = rows.filter(row => row.title);
    const innGroupsByTitle = new Map<string, Set<string>>();
    for (const row of titled) {
        if (!row.inn) continue;
        const key = `inn:${row.inn}`;
        add(key, row);
        const tKey = titleKey(row.title ?? '');
        innGroupsByTitle.set(
            tKey,
            (innGroupsByTitle.get(tKey) ?? new Set()).add(key),
        );
    }
    for (const row of titled) {
        if (row.inn) continue;
        const tKey = titleKey(row.title ?? '');
        const innKeys = innGroupsByTitle.get(tKey);
        add(innKeys?.size === 1 ? [...innKeys][0] : `title:${tKey}`, row);
    }

    const ordered = [...groups.entries()].sort(
        ([, a], [, b]) => firstRow(a) - firstRow(b),
    );
    const issues: ImportRowIssue[] = [];
    const companies = ordered.map(([groupKey, groupRows]) => {
        const sorted = [...groupRows].sort((a, b) => a.rowNumber - b.rowNumber);
        const built = buildCompany(groupKey, sorted);
        issues.push(...built.issues);
        return built.company;
    });
    return { companies, issues };
}

const firstRow = (rows: readonly NormalizedImportRow[]): number =>
    Math.min(...rows.map(row => row.rowNumber));

function buildCompany(
    groupKey: string,
    rows: NormalizedImportRow[],
): { company: ImportCompanyDraft; issues: ImportRowIssue[] } {
    const issues: ImportRowIssue[] = [];
    const title = rows[0].title ?? '';
    issues.push(...differentTitles(rows));

    const field = <K extends ScalarRowKey>(key: K, label: string) =>
        pickFirst(rows, key, label, issues);

    const inn = rows.find(row => row.inn)?.inn ?? null;
    const legalAddress = field('legalAddress', 'Юридический адрес');
    const requisiteType =
        rows.find(row => row.requisiteType)?.requisiteType ?? null;
    const contactsResult = buildCompanyContacts(rows, title);
    issues.push(...contactsResult.issues);
    const money = sumCompanyAmount(rows);
    issues.push(...money.issues);

    const company: ImportCompanyDraft = {
        groupKey,
        rowNumbers: rows.map(row => row.rowNumber),
        title,
        inn,
        requisiteType,
        canCreateRequisite: Boolean(inn && requisiteType),
        ipPerson: rows.find(row => row.ipPerson)?.ipPerson ?? null,
        region: field('region', 'Регион'),
        legalAddress,
        source: field('source', 'Источник'),
        segment: field('segment', 'Сегмент клиента'),
        listName: field('listName', 'Название списка'),
        amount: money.amount,
        currency: money.currency,
        competitors: uniqueCompetitors(rows),
        comment: joinComments(rows),
        phones: uniquePhones(rows.flatMap(row => row.companyPhones)),
        emails: uniqueStrings(rows.flatMap(row => row.companyEmails)),
        contacts: contactsResult.contacts,
    };
    return { company, issues };
}

function differentTitles(rows: NormalizedImportRow[]): ImportRowIssue[] {
    const first = rows[0];
    const firstKey = titleKey(first.title ?? '');
    return rows
        .filter(row => titleKey(row.title ?? '') !== firstKey)
        .map(row => ({
            rowNumber: row.rowNumber,
            level: 'warning' as const,
            message:
                `Разные названия у одного ИНН ${first.inn ?? ''}: «${row.title}» склеено ` +
                `с «${first.title}» из строки ${first.rowNumber} — компания получит название «${first.title}».`,
        }));
}

/**
 * Повтор — только тот же исходный текст: вторая лицензия той же линейки не
 * должна пропасть из «Конкурент (из базы)».
 */
function uniqueCompetitors(rows: NormalizedImportRow[]): CompetitorMatch[] {
    const seen = new Set<string>();
    const result: CompetitorMatch[] = [];
    for (const row of rows) {
        const match = row.competitor;
        if (!match) continue;
        const key = match.raw.toLowerCase();
        if (seen.has(key)) continue;
        seen.add(key);
        result.push(match);
    }
    return result;
}

/**
 * Комментарии строк и приписки к телефонам, затем строки по конкурентам —
 * без повторов, построчно.
 */
function joinComments(rows: NormalizedImportRow[]): string | null {
    const parts = uniqueStrings([
        ...rows.flatMap(row => [
            ...(row.comment ? [row.comment] : []),
            ...row.phoneNotes,
        ]),
        ...competitorCommentLines(rows),
    ]);
    return parts.length ? parts.join('\n') : null;
}
