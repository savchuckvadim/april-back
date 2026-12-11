/**
 * Правила разбора портала в разделе «Разборы звонков»: тип сохранённого
 * звонка приводится к тому, каким он считается на портале. Правило «один
 * холодный звонок» — сохранённый тип call показывается, отбирается и
 * считается как cold (старые разборы не переразбираются).
 *
 * Приведение — здесь и только здесь, на копии: выборка периода общая для
 * запросов (кэш витрины и память процесса) и хранит сохранённые коды. Без
 * правила каждая функция возвращает тот же объект — ответ прежний.
 */
import {
    coldSingleCallTypeOf,
    isColdSingleEnabled,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-cold-single.util';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type {
    CallListIndex,
    CallListPointDef,
    CallListQuery,
} from './calls-list.types';

type Rules = readonly PortalAnalysisRuleCode[];

/** Коды типов по правилам портала, без повторов, в прежнем порядке. */
function callTypesWithRules(types: readonly string[], rules: Rules): string[] {
    return [...new Set(types.map(type => coldSingleCallTypeOf(type, rules)))];
}

/** Выборка периода с типами звонков по правилам портала (строки — копии). */
export function callListIndexWithRules(
    index: CallListIndex,
    rules: Rules,
): CallListIndex {
    if (!isColdSingleEnabled(rules)) return index;
    return {
        ...index,
        rows: index.rows.map(row => {
            const callType = coldSingleCallTypeOf(row.callType, rules);
            return callType === row.callType ? row : { ...row, callType };
        }),
    };
}

/** Фильтр по типам: слитый тип в запросе отбирает то же, что тип, которым он стал. */
export function callListQueryWithRules(
    query: CallListQuery,
    rules: Rules,
): CallListQuery {
    if (!isColdSingleEnabled(rules)) return query;
    return { ...query, callTypes: callTypesWithRules(query.callTypes, rules) };
}

/** Пункты методики: типы звонков пункта — по правилам портала. */
export function callListPointDefsWithRules(
    defs: readonly CallListPointDef[],
    rules: Rules,
): readonly CallListPointDef[] {
    if (!isColdSingleEnabled(rules)) return defs;
    return defs.map(def => ({
        ...def,
        callTypes: callTypesWithRules(def.callTypes, rules),
    }));
}
