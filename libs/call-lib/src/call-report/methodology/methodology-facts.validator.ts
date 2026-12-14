import {
    CHECKPOINT_FACTS_CONDITIONS_MAX,
    CHECKPOINT_FACTS_FORBIDDEN_OPS,
    CHECKPOINT_FACTS_LISTS,
    type MethodologyCheckpointFacts,
    type MethodologyCheckpointFactsField,
} from './methodology-facts.types';
import { toCondition, validateCondition } from './methodology-condition';
import {
    checkpointKindOf,
    type MethodologyCheckpoint,
    type MethodologyCondition,
} from './methodology.types';
import { isRecord } from './methodology-validator.util';

/**
 * Проверка поля `facts` пункта в конфиге методики (07.12.2026,
 * methodology-facts.types): объект хотя бы с одним списком `confirm` /
 * `deny`, в каждом списке от 1 до CHECKPOINT_FACTS_CONDITIONS_MAX условий
 * только по фактам разбора (без статусов пунктов и норм), и необязательный
 * флаг `decide` (спор с фактами решают факты). Поле — только у
 * модельной проверки: у пункта с правилом и у пункта-ошибки запрещено.
 * Ошибки — по-русски, с путём; лишние поля отбрасываются. Нет поля или
 * null — не задано.
 */

const FORBIDDEN_OPS: ReadonlySet<string> = new Set(
    CHECKPOINT_FACTS_FORBIDDEN_OPS,
);

/** Коды пунктов условиям `facts` не нужны: операции checkpoint_* запрещены. */
const NO_CHECKPOINTS: ReadonlySet<string> = new Set();

function parseFactsList(
    input: unknown,
    path: string,
    errors: string[],
): MethodologyCondition[] | undefined {
    if (
        !Array.isArray(input) ||
        input.length === 0 ||
        input.length > CHECKPOINT_FACTS_CONDITIONS_MAX
    ) {
        errors.push(
            `${path}: нужен список условий по фактам — от 1 до ${CHECKPOINT_FACTS_CONDITIONS_MAX}`,
        );
        return undefined;
    }
    const conditions: MethodologyCondition[] = [];
    input.forEach((item: unknown, index) => {
        const at = `${path}[${index}]`;
        if (isRecord(item) && FORBIDDEN_OPS.has(String(item.op))) {
            errors.push(
                `${at}.op: «${String(item.op)}» — в facts только условия по фактам разбора, ` +
                    'без статусов других пунктов и норм типа звонка',
            );
            return;
        }
        const found = validateCondition(item, at, NO_CHECKPOINTS);
        if (found.length > 0) errors.push(...found);
        else conditions.push(toCondition(item as Record<string, unknown>));
    });
    return conditions;
}

/** Форма поля `facts`: объект хотя бы с одним списком условий. */
function parseFactsObject(
    input: unknown,
    path: string,
    errors: string[],
): MethodologyCheckpointFacts | undefined {
    if (!isRecord(input)) {
        errors.push(`${path}: нужен объект условий { confirm, deny }`);
        return undefined;
    }
    const given = CHECKPOINT_FACTS_LISTS.filter(
        list => input[list] !== undefined && input[list] !== null,
    );
    if (given.length === 0) {
        errors.push(
            `${path}: нужен хотя бы один список — confirm (по фактам пункт выполнен) или deny (по фактам не выполнен)`,
        );
        return undefined;
    }
    const facts: MethodologyCheckpointFacts = {};
    for (const list of given) {
        const conditions = parseFactsList(
            input[list],
            `${path}.${list}`,
            errors,
        );
        if (conditions !== undefined) facts[list] = conditions;
    }
    if (parseDecide(input.decide, path, errors)) facts.decide = true;
    return facts;
}

/**
 * Флаг `decide` (14.12.2026): спор с фактами решают факты. Не задан, null
 * или false — не включён (в итог не попадает); не boolean — ошибка.
 */
function parseDecide(input: unknown, path: string, errors: string[]): boolean {
    if (input === undefined || input === null) return false;
    if (typeof input !== 'boolean') {
        errors.push(`${path}.decide: укажите true или false`);
        return false;
    }
    return input;
}

/**
 * Поле `facts` пункта: в итог — только заданное и проверенное; у пункта
 * с правилом или пункта-ошибки — ошибка.
 */
export function parseCheckpointFacts(
    input: unknown,
    path: string,
    checkpoint: Pick<MethodologyCheckpoint, 'rule' | 'kind'>,
    errors: string[],
): MethodologyCheckpointFactsField {
    if (input === undefined || input === null) return {};
    const at = `${path}.facts`;
    if (checkpoint.rule !== undefined) {
        errors.push(
            `${at}: пункт с правилом считается кодом — сверка с фактами только у пункта, который оценивает модель`,
        );
        return {};
    }
    if (checkpointKindOf(checkpoint) === 'error') {
        errors.push(
            `${at}: у пункта-ошибки сверки с фактами нет — только у пункта-проверки`,
        );
        return {};
    }
    const facts = parseFactsObject(input, at, errors);
    return facts !== undefined ? { facts } : {};
}
