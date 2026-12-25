/**
 * Счёт KPI-отчёта из хранилища показателей по дням: та же строка
 * (`buildReportRow`) по тем же колонкам (`ReportColumnsPlan`), меняется
 * только источник чисел — `ReportRowCounts` над строками хранилища.
 * Правила не дублируются, а переиспользуются по кодам вместо bitrixId:
 *  - основная колонка — сотрудник × действие × тип(ы) как у
 *    `reportActionFilter` (`actionTypeItemsOf`: группа «Звонок» — все типы
 *    колонки, звонок по решению отдельно — свой тип);
 *  - «К исполнению» — строки по дню следующей коммуникации, `countDueTypeCodes`;
 *  - подколонки — `breakdownRowOfValues` + `countBreakdownColumn` по
 *    записям колонок-источников (первое действие каждого innerCode, как у
 *    `KpiBreakdownCalculator`);
 *  - колонки автоматических признаков — `countTagIndicator` по всем
 *    записям сотрудника за период (как у `KpiTagIndicatorsCalculator`).
 * «Просрочено (задачи)» в хранилище нет — колонка даёт 0 (её не сверяют).
 * Коды строк — сырые, как у пунктов отчёта; `#<bitrixId>` сводится с
 * пунктом нынешнего слепка.
 */
import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import type { IFieldItem } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { DAY_STORE_UNKNOWN_ITEM_PREFIX } from '../constants/day-store.const';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type {
    Filter,
    FilterInnerCode,
    ReportData,
} from '../../shared/dto/kpi.dto';
import {
    breakdownRowOfValues,
    countBreakdownColumn,
    type ReportBreakdownColumn,
    type ReportBreakdownRow,
} from '../../report/lib/report-breakdown.util';
import type { ReportColumnsPlan } from '../../report/lib/report-columns-plan.util';
import {
    countDueTypeCodes,
    REPORT_DUE_ACTION_CODES,
} from '../../report/lib/report-due.util';
import { actionTypeItemsOf } from '../../report/lib/report-main-filter.util';
import {
    countTagIndicator,
    type ReportTagIndicatorColumn,
} from '../../report/lib/report-tag-indicators.util';
import { tagRowOf } from '../../report/lib/report-tag-rows.util';
import {
    buildReportRow,
    type ReportRowCounts,
} from '../../report/lib/report-row.util';

/** Строки хранилища периода: по дню события и «К исполнению» по дню плана. */
export interface StoredReportFacts {
    /** Строки с днём события внутри периода. */
    events: readonly KpiEventFactRecord[];
    /**
     * Строки «план/перенос» с днём следующей коммуникации внутри периода.
     * null — истории до периода в хранилище нет (записи плана делаются
     * заранее): «К исполнению» отсюда считать нельзя, это не ноль, — число
     * берётся из Битрикса.
     */
    planned: readonly KpiEventFactRecord[] | null;
}

/** `#<bitrixId>` → сырой код пункта по нынешнему слепку; иначе как есть. */
function resolverOf(
    items: readonly IFieldItem[] | undefined,
): (code: string) => string {
    const byId = new Map(
        (items ?? []).map(item => [
            `${DAY_STORE_UNKNOWN_ITEM_PREFIX}${item.bitrixId}`,
            String(item.code),
        ]),
    );
    return code => byId.get(code) ?? code;
}

/**
 * Коды строк хранилища к кодам нынешнего слепка: пункт, которого не было
 * в слепке при загрузке (`#<bitrixId>`), сводится с пунктом отчёта по его
 * bitrixId — числа сходятся без перечитки.
 */
function codeNormalizer(
    plan: ReportColumnsPlan,
): (fact: KpiEventFactRecord) => KpiEventFactRecord {
    const action = resolverOf(plan.eventAction.items);
    const type = resolverOf(plan.eventActionType.items);
    return fact => ({
        ...fact,
        eventAction: action(fact.eventAction),
        eventType: type(fact.eventType),
    });
}

/**
 * Коды действий «К исполнению» для выборки из хранилища: «план» и
 * «перенос» и `#<bitrixId>` их пунктов нынешнего слепка — строки, чей
 * пункт не был известен при загрузке, иначе отсекались бы ещё в SQL.
 */
export function dueActionCodes(plan: ReportColumnsPlan): string[] {
    const ids = (plan.eventAction.items ?? [])
        .filter(item => REPORT_DUE_ACTION_CODES.includes(String(item.code)))
        .map(item => `${DAY_STORE_UNKNOWN_ITEM_PREFIX}${item.bitrixId}`);
    return [...REPORT_DUE_ACTION_CODES, ...ids];
}

/** Действие + коды его типов: что считает команда колонки. */
interface ActionMatcher {
    actionCode: string;
    typeCodes: ReadonlySet<string>;
}

function matcherOf(action: Filter, actions: readonly Filter[]): ActionMatcher {
    return {
        actionCode: String(action.actionItem.code),
        typeCodes: new Set(
            actionTypeItemsOf(action, actions).map(item => String(item.code)),
        ),
    };
}

const matches = (fact: KpiEventFactRecord, matcher: ActionMatcher): boolean =>
    fact.eventAction === matcher.actionCode &&
    matcher.typeCodes.has(fact.eventType);

function groupByUser(
    facts: readonly KpiEventFactRecord[],
): Map<number, KpiEventFactRecord[]> {
    const byUser = new Map<number, KpiEventFactRecord[]>();
    for (const fact of facts) {
        if (fact.responsibleId === null) continue;
        const list = byUser.get(fact.responsibleId) ?? [];
        list.push(fact);
        byUser.set(fact.responsibleId, list);
    }
    return byUser;
}

/** Действия-источники подколонок: первое действие каждого innerCode в порядке отчёта. */
function breakdownSources(plan: ReportColumnsPlan): Filter[] {
    const needed = new Set(
        plan.columns.flatMap(column =>
            column.kind === 'breakdown'
                ? column.breakdown.sourceInnerCodes
                : [],
        ),
    );
    const seen = new Set<FilterInnerCode>();
    return plan.reported.filter(action => {
        if (!needed.has(action.innerCode) || seen.has(action.innerCode)) {
            return false;
        }
        seen.add(action.innerCode);
        return true;
    });
}

/** Источник чисел строки сотрудника — его строки хранилища. */
function storedRowCounts(
    plan: ReportColumnsPlan,
    matchers: ReadonlyMap<Filter, ActionMatcher>,
    events: readonly KpiEventFactRecord[],
    planned: readonly KpiEventFactRecord[],
): ReportRowCounts {
    const rowsOf = (action: Filter): KpiEventFactRecord[] => {
        const matcher = matchers.get(action) ?? matcherOf(action, plan.actions);
        return events.filter(fact => matches(fact, matcher));
    };
    const due = countDueTypeCodes(
        planned.map(fact => fact.eventType),
        plan.dueColumns,
    );
    const rowsBySource = new Map<FilterInnerCode, ReportBreakdownRow[]>(
        breakdownSources(plan).map(action => [
            action.innerCode,
            rowsOf(action).map(fact =>
                breakdownRowOfValues(fact.tags, fact.clientType),
            ),
        ]),
    );
    const breakdowns = new Map<FilterInnerCode, ReportBreakdownColumn>(
        plan.columns.flatMap(column =>
            column.kind === 'breakdown'
                ? [[column.innerCode, column.breakdown] as const]
                : [],
        ),
    );
    const tagged = new Map<FilterInnerCode, ReportTagIndicatorColumn>(
        plan.columns.flatMap(column =>
            column.kind === 'tag'
                ? [[column.innerCode, column.indicator] as const]
                : [],
        ),
    );
    const allRows = tagged.size ? events.map(fact => tagRowOf(fact)) : [];
    return {
        actionCount: action => rowsOf(action).length,
        dueCount: innerCode => due.get(innerCode) ?? 0,
        breakdownCount: innerCode => {
            const column = breakdowns.get(innerCode);
            if (column) return countBreakdownColumn(column, rowsBySource);
            const indicator = tagged.get(innerCode);
            return indicator ? countTagIndicator(indicator, allRows) : 0;
        },
    };
}

/** Сотрудник строки по id: имён нет — из отчёта хранилища берутся только счётчики. */
const userOf = (id: string): BXUserDto => ({ ID: id, NAME: '', LAST_NAME: '' });

/**
 * Источник чисел строки сотрудника из строк хранилища — для отчёта
 * (`buildReportRow` с живой колонкой «Просрочено (задачи)») и сверки.
 * `planned: null` — «К исполнению» здесь 0-заглушка: число подставляет
 * вызывающий.
 */
export function storedReportCounts(
    plan: ReportColumnsPlan,
    facts: StoredReportFacts,
): (userId: string | number) => ReportRowCounts {
    const matchers = new Map<Filter, ActionMatcher>(
        plan.reported.map(action => [action, matcherOf(action, plan.actions)]),
    );
    const normalize = codeNormalizer(plan);
    const events = groupByUser(facts.events.map(normalize));
    const planned = groupByUser((facts.planned ?? []).map(normalize));
    return userId =>
        storedRowCounts(
            plan,
            matchers,
            events.get(Number(userId)) ?? [],
            planned.get(Number(userId)) ?? [],
        );
}

/**
 * Отчёт из хранилища: строка на каждого сотрудника (без строк — нули),
 * колонки — ровно те, что у отчёта из Битрикса. Сотрудники — только id.
 */
export function buildStoredReport(
    userIds: readonly string[],
    plan: ReportColumnsPlan,
    facts: StoredReportFacts,
): ReportData[] {
    const countsOf = storedReportCounts(plan, facts);
    return userIds.map(id =>
        buildReportRow(userOf(id), plan.columns, countsOf(id)),
    );
}
