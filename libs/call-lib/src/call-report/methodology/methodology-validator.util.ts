import {
    CALL_REPORT_CALL_TYPE_CODES,
    CALL_REPORT_SECTION_CODES,
    type CallReportCallTypeCode,
    type CallReportSectionCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { toCondition, validateCondition } from './methodology-condition';
import type { MethodologyCondition } from './methodology.types';
import type { MethodologyVerify } from './methodology-verify.types';

/**
 * Общие проверки валидатора конфига методики: вынесены из
 * methodology.validator по лимиту файла, их делят разбор пунктов и разбор
 * ограничителей. Ошибки — по-русски, с путём до поля; копятся в `errors`.
 */

export const isRecord = (value: unknown): value is Record<string, unknown> =>
    value !== null && typeof value === 'object' && !Array.isArray(value);

export const text = (value: unknown): string | null =>
    typeof value === 'string' && value.trim() !== '' ? value.trim() : null;

/** Необязательная строка не задана: нет, null или пусто. */
export const isUnsetText = (value: unknown): boolean =>
    value === undefined ||
    value === null ||
    (typeof value === 'string' && value.trim() === '');

/**
 * Строка от 1 до `max` знаков после обрезки пробелов; иначе ошибка
 * «путь: что — от 1 до max знаков» и undefined.
 */
export function limitedText(
    input: unknown,
    max: number,
    path: string,
    label: string,
    errors: string[],
): string | undefined {
    const value = text(input);
    if (value === null || value.length > max) {
        errors.push(`${path}: ${label} — от 1 до ${max} знаков`);
        return undefined;
    }
    return value;
}

export const isCallType = (value: unknown): value is CallReportCallTypeCode =>
    typeof value === 'string' &&
    (CALL_REPORT_CALL_TYPE_CODES as readonly string[]).includes(value);

export const isSection = (value: unknown): value is CallReportSectionCode =>
    typeof value === 'string' &&
    (CALL_REPORT_SECTION_CODES as readonly string[]).includes(value);

/** Коды типов из массива: ошибки на чужие коды, пустой список — ошибка. */
export function parseTypes(
    input: unknown,
    path: string,
    allowed: ReadonlySet<string> | null,
    errors: string[],
): CallReportCallTypeCode[] {
    if (!Array.isArray(input) || input.length === 0) {
        errors.push(`${path}: нужен непустой список типов звонков`);
        return [];
    }
    const types: CallReportCallTypeCode[] = [];
    for (const item of input) {
        if (!isCallType(item)) {
            errors.push(`${path}: неизвестный тип звонка «${String(item)}»`);
        } else if (allowed !== null && !allowed.has(item)) {
            errors.push(`${path}: тип «${item}» не входит в типы методики`);
        } else {
            types.push(item);
        }
    }
    return types;
}

/** Список условий (все — И): непустой, каждое проверено. */
export function parseConditions(
    input: unknown,
    path: string,
    checkpointCodes: ReadonlySet<string>,
    errors: string[],
): MethodologyCondition[] {
    if (!Array.isArray(input) || input.length === 0) {
        errors.push(`${path}: нужен непустой список условий`);
        return [];
    }
    const result: MethodologyCondition[] = [];
    input.forEach((item, index) => {
        const found = validateCondition(
            item,
            `${path}[${index}]`,
            checkpointCodes,
        );
        if (found.length) errors.push(...found);
        else result.push(toCondition(item as Record<string, unknown>));
    });
    return result;
}

/**
 * Необязательное значение из закрытого списка: нет или null — не задано;
 * чужое значение — ошибка с подсказкой `hint`.
 */
export function parseOption<T extends string>(
    input: unknown,
    allowed: readonly T[],
    path: string,
    hint: string,
    errors: string[],
): T | undefined {
    if (input === undefined || input === null) return undefined;
    if (
        typeof input !== 'string' ||
        !(allowed as readonly string[]).includes(input)
    ) {
        errors.push(`${path}: ${hint}`);
        return undefined;
    }
    return input as T;
}

/**
 * Проверка вердиктов `verify`: нет или null — не задана; объект — проверки
 * кодом, `quotes: true` — и проверка цитат моделью. Лишние поля
 * отбрасываются.
 */
export function parseVerify(
    input: unknown,
    errors: string[],
): MethodologyVerify | undefined {
    if (input === undefined || input === null) return undefined;
    if (!isRecord(input)) {
        errors.push(
            'verify: нужен объект проверки вердиктов, например { "quotes": true }',
        );
        return undefined;
    }
    if (input.quotes === undefined || input.quotes === null) return {};
    if (typeof input.quotes !== 'boolean') {
        errors.push(
            'verify.quotes: true — проверять цитаты моделью, false — только проверки по расшифровке',
        );
        return undefined;
    }
    return { quotes: input.quotes };
}
