import { validateCheckpointStability } from './methodology-stability-refs.validator';
import {
    CHECKPOINT_APPLICABILITY_MAX,
    CHECKPOINT_EXCLUDED_BY_MAX,
    METHODOLOGY_APPLICABILITY_FLAGS,
    METHODOLOGY_APPLICABILITY_LISTS,
    METHODOLOGY_PASS_VOTES,
    type MethodologyApplicability,
    type MethodologyPassVotes,
    type MethodologyStabilityFields,
} from './methodology-stability.types';
import {
    CHECKPOINT_CODE_PATTERN,
    type MethodologyCheckpoint,
} from './methodology.types';
import { isRecord, text } from './methodology-validator.util';

/**
 * Проверка полей устойчивости в конфиге методики (04.12.2026):
 * `excludedBy` и `applicable` пункта, `passVotes` верхнего уровня. Форма
 * полей пункта — при разборе пункта (parseCheckpointStability), ссылки на
 * другие пункты — когда разобраны все (methodology-stability-refs.validator,
 * через parseStabilityFields). Ошибки копятся все сразу, по-русски, с путём
 * до поля; лишние поля отбрасываются. Нет поля или null — не задано.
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

/** Флаги strict и neverMissed: только true или нет поля. */
function parseApplicabilityFlags(
    input: Record<string, unknown>,
    path: string,
    errors: string[],
): Pick<MethodologyApplicability, 'strict' | 'neverMissed'> {
    const flags: Pick<MethodologyApplicability, 'strict' | 'neverMissed'> = {};
    for (const flag of METHODOLOGY_APPLICABILITY_FLAGS) {
        const value = input[flag];
        if (value === undefined || value === null || value === false) continue;
        if (value === true) flags[flag] = true;
        else errors.push(`${path}.${flag}: только true или без поля`);
    }
    return flags;
}

/**
 * Условия применимости: объект хотя бы с одним списком (или neverMissed);
 * strict — только при onlyWhenDone или notWhenDone; код из notWhenDone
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
    const flags = parseApplicabilityFlags(input, path, errors);
    Object.assign(applicability, flags);
    if (given.length === 0 && flags.neverMissed !== true) {
        errors.push(
            `${path}: нужен хотя бы один список — onlyWhenDone, notWhenDone или requiredWhenDone — или neverMissed`,
        );
    }
    if (
        flags.strict === true &&
        applicability.onlyWhenDone === undefined &&
        applicability.notWhenDone === undefined
    ) {
        errors.push(
            `${path}.strict: строгие ворота нужны только вместе с onlyWhenDone или notWhenDone`,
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

/** Голосование прохода: нет или null — не задано; допустимы только 1 и 3. */
function parsePassVotes(
    input: unknown,
    errors: string[],
): MethodologyPassVotes | undefined {
    if (input === undefined || input === null) return undefined;
    const votes = METHODOLOGY_PASS_VOTES.find(value => value === input);
    if (votes === undefined) {
        errors.push(
            'passVotes: 1 (каждый запрос прохода один раз) или 3 (каждый запрос трижды, вывод по пункту — большинством)',
        );
    }
    return votes;
}

/**
 * Поля устойчивости, которые смотрят на весь конфиг: ссылки `excludedBy` и
 * `applicable` пунктов на другие пункты и голосование прохода. В итог —
 * только заданные: у конфига без них ключей нет.
 */
export function parseStabilityFields(
    input: Record<string, unknown>,
    checkpoints: readonly MethodologyCheckpoint[],
    errors: string[],
): MethodologyStabilityFields {
    validateCheckpointStability(checkpoints, input.checkpoints, errors);
    const passVotes = parsePassVotes(input.passVotes, errors);
    return passVotes !== undefined ? { passVotes } : {};
}
