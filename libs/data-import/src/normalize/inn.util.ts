import { isValidInn } from '@lib/portal-lib/pbx-duplicate/lib/normalize.util';

/** Шаблон реквизита по длине ИНН: 10 — организация, 12 — ИП. */
export const IMPORT_REQUISITE_TYPES = ['ORGANIZATION', 'IP'] as const;
export type ImportRequisiteType = (typeof IMPORT_REQUISITE_TYPES)[number];

export type InnParseResult =
    | { kind: 'empty' }
    | {
          kind: 'valid';
          inn: string;
          requisiteType: ImportRequisiteType;
          /** ИНН был без ведущего нуля (Excel съел) — дополнили. */
          padded: boolean;
      }
    | { kind: 'invalid'; raw: string; reason: string };

/**
 * ИНН из ячейки. Валидность — по контрольной сумме (isValidInn из поиска
 * дублей). Excel хранит ИНН числом и теряет ведущий ноль: 9 или 11 цифр,
 * которые с нулём впереди проходят контрольную сумму, принимаем.
 */
export function parseInn(raw: string | null | undefined): InnParseResult {
    const text = String(raw ?? '').trim();
    if (!text) return { kind: 'empty' };
    const digits = text.replace(/\D/g, '');

    if (isValidInn(digits)) return valid(digits, false);
    if (
        (digits.length === 9 || digits.length === 11) &&
        isValidInn(`0${digits}`)
    ) {
        return valid(`0${digits}`, true);
    }
    return { kind: 'invalid', raw: text, reason: invalidReason(digits) };
}

function valid(inn: string, padded: boolean): InnParseResult {
    return {
        kind: 'valid',
        inn,
        requisiteType: inn.length === 10 ? 'ORGANIZATION' : 'IP',
        padded,
    };
}

function invalidReason(digits: string): string {
    if (!digits) return 'в нём нет цифр';
    if (digits.length !== 10 && digits.length !== 12) {
        return `в нём ${digits.length} цифр, а нужно 10 (организация) или 12 (ИП)`;
    }
    return 'не сходится контрольная сумма — вероятно, опечатка';
}
