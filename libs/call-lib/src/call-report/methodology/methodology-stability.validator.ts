import {
    CHECKPOINT_APPLICABILITY_MAX,
    CHECKPOINT_EXCLUDED_BY_MAX,
    METHODOLOGY_APPLICABILITY_LISTS,
    type MethodologyApplicability,
} from './methodology-stability.types';
import {
    CHECKPOINT_CODE_PATTERN,
    type MethodologyCheckpoint,
} from './methodology.types';
import { isRecord, text } from './methodology-validator.util';

/**
 * Проверка полей устойчивости в конфиге методики (04.12.2026):
 * `excludedBy` и `applicable` пункта. Форма полей — при разборе пункта
 * (parseCheckpointStability), ссылки на другие пункты — когда разобраны все
 * (methodology-stability-refs.validator). Ошибки копятся все сразу,
 * по-русски, с путём до поля; лишние поля отбрасываются. Нет поля или null
 * — не задано.
 */

type StabilityFields = Pick<MethodologyCheckpoint, 'excludedBy' | 'applicable'>;

/** Список кодов пунктов: от 1 до `max`, коды по шаблону, без повторов. */
function parseCodeList(
    input: unknown,
    path: string,
    max: number,
    errors: string[],
): string[] | undefined {
    if (!Array.isArray(input) || input.length === 0 || input.length > max) {
        errors.push(`${path}: нужен список кодов пунктов — от 1 до ${max}`);
        return undefined;
    }
    const codes: string[] = [];
    input.forEach((item: unknown, index) => {
        const at = `${path}[${index}]`;
        const code = text(item);
        if (code === null || !CHECKPOINT_CODE_PATTERN.test(code)) {
            errors.push(
                `${at}: код пункта — латиница, цифры, точка, подчёркивание, дефис`,
            );
        } else if (codes.includes(code)) {
            errors.push(`${at}: пункт «${code}» повторяется`);
        } else {
            codes.push(code);
        }
    });
    return codes;
}

/**
 * Условия применимости: объект хотя бы с одним списком; код из notWhenDone
 * не может стоять в onlyWhenDone или requiredWhenDone того же пункта.
 */
function parseApplicability(
    input: unknown,
    path: string,
    errors: string[],
): MethodologyApplicability | undefined {
    if (!isRecord(input)) {
        errors.push(
            `${path}: нужен объект условий { onlyWhenDone, notWhenDone, requiredWhenDone }`,
        );
        return undefined;
    }
    const applicability: MethodologyApplicability = {};
    const given = METHODOLOGY_APPLICABILITY_LISTS.filter(
        list => input[list] !== undefined && input[list] !== null,
    );
    for (const list of given) {
        const codes = parseCodeList(
            input[list],
            `${path}.${list}`,
            CHECKPOINT_APPLICABILITY_MAX,
            errors,
        );
        if (codes !== undefined) applicability[list] = codes;
    }
    if (given.length === 0) {
        errors.push(
            `${path}: нужен хотя бы один список — onlyWhenDone, notWhenDone или requiredWhenDone`,
        );
    }
    const positive = new Set([
        ...(applicability.onlyWhenDone ?? []),
        ...(applicability.requiredWhenDone ?? []),
    ]);
    (applicability.notWhenDone ?? []).forEach((code, index) => {
        if (!positive.has(code)) return;
        errors.push(
            `${path}.notWhenDone[${index}]: «${code}» уже стоит в onlyWhenDone или requiredWhenDone — ` +
                'один пункт не может и делать пункт неприменимым, и быть нужным сделанным',
        );
    });
    return applicability;
}

/** Форма полей устойчивости пункта; ссылки — methodology-stability-refs.validator. */
export function parseCheckpointStability(
    item: Record<string, unknown>,
    path: string,
    errors: string[],
): StabilityFields {
    const fields: StabilityFields = {};
    if (item.excludedBy !== undefined && item.excludedBy !== null) {
        const excludedBy = parseCodeList(
            item.excludedBy,
            `${path}.excludedBy`,
            CHECKPOINT_EXCLUDED_BY_MAX,
            errors,
        );
        if (excludedBy !== undefined) fields.excludedBy = excludedBy;
    }
    if (item.applicable !== undefined && item.applicable !== null) {
        const applicable = parseApplicability(
            item.applicable,
            `${path}.applicable`,
            errors,
        );
        if (applicable !== undefined) fields.applicable = applicable;
    }
    return fields;
}
