/**
 * Раскладка «от цели» из `ais.user_result.methodology` (03.12.2026):
 * названия групп и блок цели. Старый разбор этих полей не несёт — названий
 * нет, цели нет. Поле не того типа читается как отсутствующее; исключений
 * нет. Чистые функции.
 */
import {
    asBoolean,
    asNumber,
    asRecord,
    asRecordArray,
} from '@lib/call-lib/call-report-analytics/lib/json-value.util';
import type {
    MethodologyGoalCauseOutcome,
    MethodologyGoalCriterionOutcome,
    MethodologyGoalFailure,
    MethodologyGoalLevelOutcome,
    MethodologyGoalOutcome,
} from '@lib/call-lib/call-report/methodology/methodology-goal.types';
import { readText } from './call-page-evidence.reader';

type Json = Record<string, unknown>;

const present = <T>(items: (T | null)[]): T[] =>
    items.filter((item): item is T => item !== null);

/** Названия групп «код → название»; нет или не объект — пусто. */
export function readGroupTitles(value: unknown): Record<string, string> {
    const titles: Record<string, string> = {};
    for (const [code, title] of Object.entries(asRecord(value) ?? {})) {
        const text = readText(title);
        if (text !== null) titles[code] = text;
    }
    return titles;
}

function criterionOf(item: Json): MethodologyGoalCriterionOutcome | null {
    const checkpoint = readText(item.checkpoint);
    return checkpoint === null
        ? null
        : { checkpoint, met: asBoolean(item.met) };
}

function levelOf(item: Json): MethodologyGoalLevelOutcome | null {
    const code = readText(item.code);
    const title = readText(item.title);
    if (code === null || title === null) return null;
    const criteria = present(asRecordArray(item.criteria).map(criterionOf));
    const text = readText(item.text);
    return {
        code,
        title,
        ...(text !== null ? { text } : {}),
        achieved: asBoolean(item.achieved),
        criteria,
        met:
            asNumber(item.met) ??
            criteria.filter(criterion => criterion.met === true).length,
        total: asNumber(item.total) ?? criteria.length,
    };
}

function causeOf(item: Json): MethodologyGoalCauseOutcome | null {
    const checkpoint = readText(item.checkpoint);
    const text = readText(item.text);
    return checkpoint === null || text === null ? null : { checkpoint, text };
}

function failureOf(value: unknown): MethodologyGoalFailure | null {
    const record = asRecord(value);
    if (record === null) return null;
    const level = readText(record.level);
    const criterion = readText(record.criterion);
    const text = readText(record.text);
    if (level === null || criterion === null || text === null) return null;
    const causes = present(asRecordArray(record.causes).map(causeOf));
    return {
        level,
        criterion,
        text,
        causes,
        circumstances: asBoolean(record.circumstances) ?? causes.length === 0,
    };
}

/** Блок цели; нет заголовка или ни одного уровня — цели нет (null). */
export function readGoal(value: unknown): MethodologyGoalOutcome | null {
    const record = asRecord(value);
    const title = readText(record?.title);
    if (record === null || title === null) return null;
    const levels = present(asRecordArray(record.levels).map(levelOf));
    if (levels.length === 0) return null;
    return {
        title,
        achieved: readText(record.achieved),
        levels,
        mainFailure: failureOf(record.mainFailure),
    };
}
