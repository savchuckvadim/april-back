import {
    CHECKPOINT_BADGE_MAX_LENGTH,
    CHECKPOINT_CODE_PATTERN,
    CHECKPOINT_EVIDENCE_KINDS,
    CHECKPOINT_GROUP_SPIRALS,
    CHECKPOINT_KINDS,
    CHECKPOINT_SUBJECTS,
    METHODOLOGY_GROUPS_MAX,
    checkpointGroupOf,
    checkpointKindOf,
    type CheckpointKind,
    type CheckpointSubject,
    type MethodologyCap,
    type MethodologyCheckpoint,
    type MethodologyCondition,
} from './methodology.types';
import {
    isRecord,
    parseConditions,
    parseOption,
    parseTypes,
    text,
} from './methodology-validator.util';
import { parseCheckpointFacts } from './methodology-facts.validator';
import { parseCheckpointFail } from './methodology-goal.validator';
import { parseCheckpointStability } from './methodology-stability.validator';

/**
 * Разбор и проверка чек-пунктов конфига методики: вынесено из
 * methodology.validator по лимиту файла. Ошибки — по-русски, с путём.
 */

/**
 * Бейдж пункта: пусто или null — не задан; не строка или длиннее предела —
 * ошибка. Возвращает обрезанное название либо undefined.
 */
function parseBadge(
    input: unknown,
    path: string,
    errors: string[],
): string | undefined {
    if (input === undefined || input === null) return undefined;
    if (typeof input !== 'string') {
        errors.push(`${path}.badge: название бейджа — строка`);
        return undefined;
    }
    const badge = input.trim();
    if (badge === '') return undefined;
    if (badge.length > CHECKPOINT_BADGE_MAX_LENGTH) {
        errors.push(
            `${path}.badge: название бейджа — не длиннее ${CHECKPOINT_BADGE_MAX_LENGTH} знаков`,
        );
        return undefined;
    }
    return badge;
}

/** Необязательный признак пункта (badgeMain, ending): только true или false. */
function parseFlag(
    input: unknown,
    path: string,
    field: 'badgeMain' | 'ending',
    errors: string[],
): boolean {
    if (input === undefined) return false;
    if (typeof input !== 'boolean') {
        errors.push(`${path}.${field}: укажите true или false`);
        return false;
    }
    return input;
}

/**
 * Группа пункта: нет, null или пусто — не задана; код по шаблону кодов
 * пунктов; код запроса спиралей занят.
 */
function parseGroup(
    input: unknown,
    path: string,
    errors: string[],
): string | undefined {
    if (input === undefined || input === null) return undefined;
    if (typeof input === 'string' && input.trim() === '') return undefined;
    const group = text(input);
    if (group === null || !CHECKPOINT_CODE_PATTERN.test(group)) {
        errors.push(
            `${path}.group: код группы — латиница, цифры, точка, подчёркивание, дефис`,
        );
        return undefined;
    }
    if (group === CHECKPOINT_GROUP_SPIRALS) {
        errors.push(
            `${path}.group: код «${CHECKPOINT_GROUP_SPIRALS}» занят запросом спиралей — выберите другой`,
        );
        return undefined;
    }
    return group;
}

type CheckpointOptions = Pick<
    MethodologyCheckpoint,
    'kind' | 'subject' | 'group' | 'fail' | 'excludedBy' | 'applicable'
>;

/**
 * Вид пункта, чьи слова и группа (01.12.2026), формулировка «не сделано»
 * для блока цели (03.12.2026), взаимоисключение и применимость
 * (04.12.2026) — необязательные поля.
 */
function parseCheckpointOptions(
    item: Record<string, unknown>,
    path: string,
    errors: string[],
): CheckpointOptions {
    const options: CheckpointOptions = {};
    const kind = parseOption<CheckpointKind>(
        item.kind,
        CHECKPOINT_KINDS,
        `${path}.kind`,
        'check (проверка: менеджер сделал) или error (ошибка: менеджер допустил)',
        errors,
    );
    if (kind !== undefined) options.kind = kind;
    const subject = parseOption<CheckpointSubject>(
        item.subject,
        CHECKPOINT_SUBJECTS,
        `${path}.subject`,
        'manager (подтверждают слова менеджера) или client (слова клиента)',
        errors,
    );
    if (subject !== undefined) options.subject = subject;
    const group = parseGroup(item.group, path, errors);
    if (group !== undefined) options.group = group;
    const fail = parseCheckpointFail(item.fail, path, kind, errors);
    if (fail !== undefined) options.fail = fail;
    return Object.assign(options, parseCheckpointStability(item, path, errors));
}

export function parseCheckpoints(
    input: unknown,
    allowedTypes: ReadonlySet<string>,
    errors: string[],
): MethodologyCheckpoint[] {
    if (!Array.isArray(input)) {
        errors.push('checkpoints: нужен список пунктов');
        return [];
    }
    const seen = new Set<string>();
    const codes = new Set(
        input.map(item =>
            isRecord(item) && typeof item.code === 'string' ? item.code : '',
        ),
    );
    const result: MethodologyCheckpoint[] = [];
    input.forEach((item, index) => {
        const path = `checkpoints[${index}]`;
        if (!isRecord(item)) {
            errors.push(`${path}: пункт должен быть объектом`);
            return;
        }
        const code = text(item.code);
        if (code === null || !CHECKPOINT_CODE_PATTERN.test(code)) {
            errors.push(
                `${path}.code: код пункта — латиница, цифры, точка, подчёркивание, дефис`,
            );
            return;
        }
        if (seen.has(code))
            errors.push(`${path}.code: пункт «${code}» повторяется`);
        seen.add(code);
        const title = text(item.title);
        if (title === null)
            errors.push(`${path}.title: нужна формулировка пункта`);
        const evidence = typeof item.evidence === 'string' ? item.evidence : '';
        if (
            !(CHECKPOINT_EVIDENCE_KINDS as readonly string[]).includes(evidence)
        ) {
            errors.push(
                `${path}.evidence: quote (с цитатой) или fact (факт разговора)`,
            );
        }
        if (typeof item.mandatory !== 'boolean') {
            errors.push(`${path}.mandatory: укажите true или false`);
        }
        const types = parseTypes(
            item.types,
            `${path}.types`,
            allowedTypes,
            errors,
        );
        const rule =
            item.rule === undefined
                ? undefined
                : parseConditions(item.rule, `${path}.rule`, codes, errors);
        const checkpoint: MethodologyCheckpoint = {
            code,
            title: title ?? '',
            types,
            evidence: evidence as MethodologyCheckpoint['evidence'],
            mandatory: item.mandatory === true,
        };
        const hint = text(item.hint);
        if (hint !== null) checkpoint.hint = hint;
        const product = text(item.product);
        if (product !== null) checkpoint.product = product;
        const badge = parseBadge(item.badge, path, errors);
        if (badge !== undefined) checkpoint.badge = badge;
        if (parseFlag(item.badgeMain, path, 'badgeMain', errors))
            checkpoint.badgeMain = true;
        if (parseFlag(item.ending, path, 'ending', errors)) {
            checkpoint.ending = true;
        }
        if (rule !== undefined) checkpoint.rule = rule;
        Object.assign(checkpoint, parseCheckpointOptions(item, path, errors));
        Object.assign(
            checkpoint,
            parseCheckpointFacts(item.facts, path, checkpoint, errors),
        );
        // Ошибку модель засчитывает только с цитатой (правка ревью
        // 02.12.2026): пункт-ошибка без правила — только evidence: quote.
        if (
            checkpoint.kind === 'error' &&
            checkpoint.rule === undefined &&
            evidence === 'fact'
        ) {
            errors.push(
                `${path}.evidence: пункт-ошибка подтверждается только дословной цитатой — укажите quote`,
            );
        }
        result.push(checkpoint);
    });
    return result;
}

/**
 * Режим групп: на каждый тип звонка — не больше METHODOLOGY_GROUPS_MAX
 * групп среди пунктов, которые спрашиваются у модели (без правила кода).
 * Запрос спиралей в предел не входит. Пунктов в группе — сколько угодно.
 */
export function validateGroupLimit(
    types: readonly string[],
    checkpoints: readonly MethodologyCheckpoint[],
    errors: string[],
): void {
    for (const type of types) {
        const groups = new Set(
            checkpoints
                .filter(
                    checkpoint =>
                        checkpoint.rule === undefined &&
                        (checkpoint.types as readonly string[]).includes(type),
                )
                .map(checkpointGroupOf),
        );
        if (groups.size > METHODOLOGY_GROUPS_MAX) {
            errors.push(
                `checkpoints: у типа «${type}» групп пунктов ${groups.size} — в режиме групп не больше ${METHODOLOGY_GROUPS_MAX} запросов на звонок`,
            );
        }
    }
}

/**
 * Условие «пункт пропущен» по пункту-ошибке (правка ревью 02.12.2026):
 * у ошибки «пропущен» значит «ошибки не было» — ограничитель или правило
 * на нём срабатывали бы за хорошую работу. Условие по ошибке — только
 * checkpoint_done («ошибка допущена»).
 */
export function validateErrorConditions(
    checkpoints: readonly MethodologyCheckpoint[],
    caps: readonly MethodologyCap[],
    errors: string[],
): void {
    const errorCodes = new Set(
        checkpoints
            .filter(checkpoint => checkpointKindOf(checkpoint) === 'error')
            .map(checkpoint => checkpoint.code),
    );
    if (errorCodes.size === 0) return;
    const check = (
        conditions: readonly MethodologyCondition[],
        path: string,
    ): void =>
        conditions.forEach((condition, index) => {
            if (
                condition.op === 'checkpoint_missed' &&
                condition.checkpoint !== undefined &&
                errorCodes.has(condition.checkpoint)
            ) {
                errors.push(
                    `${path}[${index}].op: «${condition.checkpoint}» — пункт-ошибка, ` +
                        'у него «пропущен» значит «ошибки не было»; условие по ошибке — ' +
                        'checkpoint_done (ошибка допущена)',
                );
            }
        });
    checkpoints.forEach((checkpoint, index) => {
        if (checkpoint.rule !== undefined) {
            check(checkpoint.rule, `checkpoints[${index}].rule`);
        }
    });
    caps.forEach((cap, index) => check(cap.when, `caps[${index}].when`));
}
