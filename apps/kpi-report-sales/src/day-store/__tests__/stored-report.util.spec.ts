import type { KpiEventFactRecord } from '@lib/kpi-day-store';
import type { BXUserDto } from '../../shared/dto/bx-user.dto';
import type {
    Filter,
    FilterInnerCode,
    ReportData,
} from '../../shared/dto/kpi.dto';
import {
    firstScalar,
    normalizeBitrixDateTime,
} from '../../shared/lib/list-element-value.util';
import type { ListElementRow } from '../../shared/lib/list-elements-batch.util';
import { normalizeReportPeriod } from '../../shared/lib/date-util';
import {
    breakdownRowOf,
    countBreakdownColumn,
    type ReportBreakdownRow,
} from '../../report/lib/report-breakdown.util';
import {
    buildReportColumnsPlan,
    type ReportColumnsPlan,
} from '../../report/lib/report-columns-plan.util';
import {
    countDueRows,
    dueTypeCodesById,
    fieldItemIds,
    REPORT_DUE_ACTION_CODES,
} from '../../report/lib/report-due.util';
import {
    reportActionFilter,
    type ReportBatchFields,
} from '../../report/lib/report-main-filter.util';
import { buildReportRow } from '../../report/lib/report-row.util';
import { resolveReportViewOptions } from '../../report/lib/report-view-options';
import { resolveDayStoreListFields } from '../lib/day-store-list-fields.util';
import { mapListElementToFact } from '../lib/kpi-event-fact.mapper';
import { buildStoredReport, dueActionCodes } from '../lib/stored-report.util';
import {
    ACTION_IDS,
    DAY_STORE_DEPARTAMENT,
    DAY_STORE_LIST_FIELDS,
    dayStorePortalModel,
    listRow,
    TYPE_IDS,
    type FixtureRecord,
} from './day-store.fixture';

const PERIOD = normalizeReportPeriod('2026-12-01', '2026-12-14');

const VIEW = resolveReportViewOptions({
    dueEnabled: true,
    decisionCallsEnabled: true,
    tasksOverdueEnabled: true,
    tagColumns: [
        {
            tag: 'law_forum',
            indicators: ['presentation_done', 'result_communication_done'],
            title: 'Форум',
        },
    ],
    clientTypeSplit: ['call_done', 'presentation_done__tag__law_forum'],
});

/**
 * Фильтр списка «как Битрикс»: равенство или вхождение в список по
 * bitrixId, `>`/`>=`/`<` — по дате (`DD.MM.YYYY` — начало дня).
 */
function matchesFilter(
    row: ListElementRow,
    filter: Record<string, unknown>,
): boolean {
    return Object.entries(filter).every(([key, expected]) => {
        const [, op, prop] = /^(>=|>|<)?(.+)$/.exec(key) ?? [];
        const actual = firstScalar(row[prop]);
        if (!op) {
            const list = Array.isArray(expected) ? expected : [expected];
            return list.map(String).includes(actual ?? '');
        }
        const value = normalizeBitrixDateTime(actual);
        const bound = normalizeBitrixDateTime(String(expected));
        if (!value || !bound) return false;
        if (op === '>=') return value >= bound;
        if (op === '>') return value > bound;
        return value < bound;
    });
}

/** Отчёт «из Битрикса»: те же фильтры и счёт, что у use-case и калькуляторов. */
function bitrixReport(
    rows: readonly ListElementRow[],
    plan: ReportColumnsPlan,
    departament: readonly BXUserDto[],
): ReportData[] {
    const { found } = plan;
    const keys: ReportBatchFields = {
        listId: '55',
        actionId: String(found.actionId),
        actionTypeId: String(found.actionTypeId),
        eventResponsibleId: String(found.eventResponsibleId),
        dateFieldForHookFrom: String(found.dateFieldForHookFrom),
        dateFieldForHookTo: String(found.dateFieldForHookTo),
    };
    const typeCodesById = dueTypeCodesById(
        plan.eventActionType.items,
        plan.dueColumns,
    );
    const planKey = String(found.due.planDate?.filterKey);
    return departament.map(user => {
        const rowsOf = (action: Filter): ListElementRow[] =>
            rows.filter(row =>
                matchesFilter(
                    row,
                    reportActionFilter(
                        user,
                        action,
                        plan.actions,
                        keys,
                        PERIOD,
                    ),
                ),
            );
        const dueRows = rows.filter(row =>
            matchesFilter(row, {
                [keys.eventResponsibleId]: user.ID,
                [keys.actionId]: fieldItemIds(
                    plan.eventAction.items,
                    REPORT_DUE_ACTION_CODES,
                ),
                [keys.actionTypeId]: [...typeCodesById.keys()],
                [`>=${planKey}`]: PERIOD.bitrixFrom,
                [`<${planKey}`]: PERIOD.bitrixTo,
            }),
        );
        const due = countDueRows(
            dueRows,
            plan.dueColumns,
            found.due,
            typeCodesById,
        );
        const rowsBySource = new Map<FilterInnerCode, ReportBreakdownRow[]>();
        for (const action of plan.reported) {
            if (rowsBySource.has(action.innerCode)) continue;
            rowsBySource.set(
                action.innerCode,
                rowsOf(action).map(row => breakdownRowOf(row, found.breakdown)),
            );
        }
        return buildReportRow(user, plan.columns, {
            actionCount: action => rowsOf(action).length,
            dueCount: innerCode => due.get(innerCode) ?? 0,
            breakdownCount: innerCode => {
                const column = plan.columns.find(
                    entry =>
                        entry.kind === 'breakdown' &&
                        entry.innerCode === innerCode,
                );
                return column?.kind === 'breakdown'
                    ? countBreakdownColumn(column.breakdown, rowsBySource)
                    : 0;
            },
        });
    });
}

/** Строки хранилища тех же записей (через разбор записи). */
function storedFacts(rows: readonly ListElementRow[]): {
    events: KpiEventFactRecord[];
    planned: KpiEventFactRecord[];
} {
    const fields = resolveDayStoreListFields(dayStorePortalModel());
    const records = rows.flatMap(row => {
        const { fact } = mapListElementToFact(row, fields);
        return fact
            ? [
                  {
                      elementId: fact.elementId,
                      eventAt: fact.eventAt,
                      eventDay: fact.eventDay,
                      planDay: fact.planDay,
                      responsibleId: fact.responsibleId,
                      eventType: fact.eventType,
                      eventAction: fact.eventAction,
                      clientType: fact.clientType,
                      tags: fact.tags,
                      companyId: fact.companyId,
                      leadId: fact.leadId,
                      dealId: fact.dealId,
                  },
              ]
            : [];
    });
    const inPeriod = (day: string | null): boolean =>
        day !== null && day >= PERIOD.fromIso && day <= PERIOD.toIsoInclusive;
    return {
        // Как выборка репозитория: дни события и дни плана внутри периода.
        events: records.filter(record => inPeriod(record.eventDay)),
        planned: records.filter(
            record =>
                inPeriod(record.planDay) &&
                REPORT_DUE_ACTION_CODES.includes(record.eventAction),
        ),
    };
}

const at = (day: number, time = '10:00:00'): string =>
    `${String(day).padStart(2, '0')}.12.2026 ${time}`;

const RECORDS: FixtureRecord[] = [
    // Группа «Звонок»: холодный, входящий, звонок, по решению — все в call_*.
    {
        id: 1,
        type: 'xo',
        action: 'done',
        user: 7,
        date: at(2),
        clientType: 'state',
    },
    {
        id: 2,
        type: 'come_call',
        action: 'done',
        user: 7,
        date: at(3),
        clientType: 'commerc',
    },
    { id: 3, type: 'call', action: 'done', user: 7, date: at(4) },
    {
        id: 4,
        type: 'call_in_progress',
        action: 'done',
        user: 7,
        date: at(5),
        clientType: 'ip',
    },
    { id: 5, type: 'call', action: 'plan', user: 7, date: at(5), plan: at(10) },
    {
        id: 6,
        type: 'call_in_progress',
        action: 'plan',
        user: 8,
        date: at(6),
        plan: at(14, '18:00:00'),
    },
    { id: 7, type: 'xo', action: 'pound', user: 8, date: at(6), plan: at(12) },
    // Заявка и презентации, признаки и разрез.
    { id: 8, type: 'site', action: 'done', user: 8, date: at(7) },
    { id: 9, type: 'site', action: 'plan', user: 8, date: at(7), plan: at(9) },
    {
        id: 10,
        type: 'presentation',
        action: 'done',
        user: 7,
        date: at(8),
        tags: ['law_forum'],
        clientType: 'state',
    },
    {
        id: 11,
        type: 'presentation',
        action: 'done',
        user: 7,
        date: at(8),
        tags: ['law_forum'],
        clientType: 'commerc',
    },
    {
        id: 12,
        type: 'presentation',
        action: 'done',
        user: 8,
        date: at(9),
        tags: ['other'],
    },
    {
        id: 13,
        type: 'presentation',
        action: 'plan',
        user: 8,
        date: at(9),
        plan: at(11),
    },
    { id: 14, type: 'presentation_uniq', action: 'done', user: 7, date: at(8) },
    { id: 15, type: 'ev_offer', action: 'act_send', user: 8, date: at(13) },
    // Вне периода по дате события, но «К исполнению» — по дате плана в периоде.
    {
        id: 16,
        type: 'presentation',
        action: 'plan',
        user: 7,
        date: '28.11.2026 12:00:00',
        plan: at(3),
    },
    {
        id: 17,
        type: 'call',
        action: 'done',
        user: 7,
        date: '15.12.2026 09:00:00',
    },
    // План вне периода — не «К исполнению».
    {
        id: 18,
        type: 'call',
        action: 'plan',
        user: 7,
        date: at(13),
        plan: '20.12.2026 10:00:00',
    },
    // Чужой сотрудник и запись без типа.
    { id: 19, type: 'call', action: 'done', user: 99, date: at(4) },
    { id: 20, action: 'done', user: 7, date: at(4) },
];

const USER_IDS = DAY_STORE_DEPARTAMENT.map(user => user.ID);

describe('buildStoredReport: счёт из хранилища = счёт отчёта из Битрикса', () => {
    const plan = buildReportColumnsPlan(DAY_STORE_LIST_FIELDS, VIEW);
    const rows = RECORDS.map(listRow);

    it('все колонки сотрудников совпадают с отчётом по тем же записям', () => {
        const expected = bitrixReport(rows, plan, DAY_STORE_DEPARTAMENT);
        const stored = buildStoredReport(USER_IDS, plan, storedFacts(rows));
        // Имён в отчёте хранилища нет — сравниваются id и колонки.
        const countsOf = (report: ReportData[]) =>
            report.map(row => ({ id: row.id, kpi: row.kpi }));
        expect(countsOf(stored)).toEqual(countsOf(expected));
    });

    it('проверяемые колонки действительно непустые (фикстура не тривиальна)', () => {
        const [anna, boris] = buildStoredReport(
            USER_IDS,
            plan,
            storedFacts(rows),
        );
        const count = (row: ReportData, code: string): number | undefined =>
            row.kpi.find(kpi => kpi.id === code)?.count;
        // «Звонок» — группа: xo + входящий + звонок + по решению.
        expect(count(anna, 'call_done')).toBe(4);
        // Звонок по решению — отдельно, и он же в «Звонке».
        expect(count(anna, 'call_in_progress_done')).toBe(1);
        expect(count(boris, 'call_in_progress_plan')).toBe(1);
        expect(count(boris, 'call_plan')).toBe(1);
        // «К исполнению»: звонок (план 10-го) и презентация (план 3-го
        // из записи 28.11) у Анны; у Бориса — заявка, звонок по решению,
        // перенос xo и презентация.
        expect(count(anna, 'call_due')).toBe(1);
        expect(count(anna, 'presentation_due')).toBe(1);
        expect(count(boris, 'result_communication_due')).toBe(4);
        // Подколонки: признак и разрез.
        expect(count(anna, 'presentation_done__tag__law_forum')).toBe(2);
        expect(
            count(anna, 'presentation_done__tag__law_forum__ct__state'),
        ).toBe(1);
        expect(count(anna, 'call_done__ct__other')).toBe(2);
        // Задач в хранилище нет — колонка есть и равна 0.
        expect(count(anna, 'tasks_overdue')).toBe(0);
    });

    it('«Взято в работу» и «На решение»: записи сотрудника с признаком за период, любой тип и действие', () => {
        const tagPlan = buildReportColumnsPlan(
            DAY_STORE_LIST_FIELDS,
            resolveReportViewOptions({
                takenToWorkEnabled: true,
                sentToDecisionEnabled: true,
            }),
        );
        const tagRows = [
            ...RECORDS,
            {
                id: 30,
                type: 'call',
                action: 'done',
                user: 7,
                date: at(4),
                tags: ['taken_to_work'],
                clientType: 'state',
                crm: ['CO_5'],
            },
            {
                id: 31,
                type: 'xo',
                action: 'done',
                user: 7,
                date: at(5),
                tags: ['taken_to_work'],
                clientType: 'fiz',
                crm: ['CO_6'],
            },
            // Тот же клиент второй записью — одна единица.
            {
                id: 35,
                type: 'call',
                action: 'plan',
                user: 7,
                date: at(5),
                tags: ['taken_to_work'],
                clientType: 'fiz',
                crm: ['CO_6'],
            },
            {
                id: 32,
                type: 'call',
                action: 'done',
                user: 7,
                date: at(6),
                tags: ['taken_to_work'],
            },
            {
                id: 33,
                type: 'call_in_progress',
                action: 'plan',
                user: 7,
                date: at(6),
                tags: ['sent_to_decision'],
                crm: ['CO_5', 'D_9'],
            },
            // Клиент CO_7: «бюджет» раньше, «коммерция» позже — коммерсы.
            {
                id: 37,
                type: 'call',
                action: 'done',
                user: 7,
                date: at(4),
                tags: ['taken_to_work'],
                clientType: 'state',
                crm: ['CO_7'],
            },
            {
                id: 38,
                type: 'call',
                action: 'done',
                user: 7,
                date: at(8),
                tags: ['taken_to_work'],
                clientType: 'commerc',
                crm: ['CO_7'],
            },
            // Та же сделка — одна единица «На решение».
            {
                id: 36,
                type: 'call_in_progress',
                action: 'plan',
                user: 7,
                date: at(7),
                tags: ['sent_to_decision'],
                crm: ['CO_5', 'D_9'],
            },
            // Вне периода — не считается.
            {
                id: 34,
                type: 'call',
                action: 'done',
                user: 7,
                date: '15.12.2026 09:00:00',
                tags: ['taken_to_work'],
                clientType: 'state',
            },
        ] satisfies FixtureRecord[];
        const [anna, boris] = buildStoredReport(
            USER_IDS,
            tagPlan,
            storedFacts(tagRows.map(listRow)),
        );
        const count = (row: ReportData, code: string): number | undefined =>
            row.kpi.find(kpi => kpi.id === code)?.count;

        // Различные клиенты: CO_5, CO_6 (две записи), CO_7 (две) и запись без
        // привязки; корзина — по последней записи клиента.
        expect(count(anna, 'taken_to_work')).toBe(4);
        expect(count(anna, 'taken_to_work__ct__state')).toBe(1);
        // Физлицо — коммерция по умолчанию; CO_7 — по поздней записи;
        // без типа — только во «всего».
        expect(count(anna, 'taken_to_work__ct__commerc')).toBe(2);
        // Различные сделки: D_9 (две записи).
        expect(count(anna, 'sent_to_decision')).toBe(1);
        expect(count(boris, 'taken_to_work')).toBe(0);
    });

    it('строка с #<bitrixId> (пункта не было в слепке) сводится с пунктом после обновления слепка', () => {
        const fact = (
            elementId: number,
            eventType: string,
            eventAction: string,
        ): KpiEventFactRecord => ({
            elementId,
            eventAt: '2026-12-05 10:00:00',
            eventDay: '2026-12-05',
            planDay: null,
            responsibleId: 7,
            eventType,
            eventAction,
            clientType: null,
            tags: [],
            companyId: null,
            leadId: null,
            dealId: null,
        });
        const [byId] = buildStoredReport(USER_IDS, plan, {
            // 22 — «Звонок», 12 — «Факт» в нынешнем слепке.
            events: [fact(1, '#22', '#12'), fact(2, 'call', 'done')],
            planned: [],
        });
        const [unknown] = buildStoredReport(USER_IDS, plan, {
            events: [fact(1, '#999', '#12')],
            planned: [],
        });
        const callDone = (row: ReportData): number | undefined =>
            row.kpi.find(kpi => kpi.id === 'call_done')?.count;
        expect(callDone(byId)).toBe(2);
        expect(callDone(unknown)).toBe(0);
    });

    it('строка «план» с типом #<id> (пункта не было в слепке) попадает в свою колонку «К исполнению»', () => {
        const planned = (
            elementId: number,
            eventType: string,
            eventAction: string,
        ): KpiEventFactRecord => ({
            elementId,
            eventAt: '2026-11-28 10:00:00',
            eventDay: '2026-11-28',
            planDay: '2026-12-05',
            responsibleId: 7,
            eventType,
            eventAction,
            clientType: null,
            tags: [],
            companyId: null,
            leadId: null,
            dealId: null,
        });
        const [anna] = buildStoredReport(USER_IDS, plan, {
            events: [],
            planned: [
                planned(1, `#${TYPE_IDS.presentation}`, 'plan'),
                planned(2, `#${TYPE_IDS.call}`, `#${ACTION_IDS.pound}`),
                planned(3, '#999', 'plan'),
            ],
        });
        const count = (code: string): number | undefined =>
            anna.kpi.find(kpi => kpi.id === code)?.count;
        expect(count('presentation_due')).toBe(1);
        expect(count('call_due')).toBe(1);
        // Выборка из базы берёт и #<id> пунктов «план»/«перенос».
        expect(dueActionCodes(plan)).toEqual(
            expect.arrayContaining([
                `#${ACTION_IDS.plan}`,
                `#${ACTION_IDS.pound}`,
            ]),
        );
    });

    it('«ИП, физлица, адвокаты — в коммерцию»: хранилище и Битрикс считают одинаково, пустой тип — «тип не задан»', () => {
        const merged = buildReportColumnsPlan(
            DAY_STORE_LIST_FIELDS,
            resolveReportViewOptions({
                ...VIEW,
                clientTypeCommerceMerge: true,
            }),
        );
        const mergedRows = [
            ...RECORDS,
            {
                id: 30,
                type: 'call',
                action: 'done',
                user: 7,
                date: at(4),
                clientType: 'fiz',
            },
            {
                id: 31,
                type: 'call',
                action: 'done',
                user: 7,
                date: at(4),
                clientType: 'layer',
            },
        ].map(record => listRow(record as FixtureRecord));
        const expected = bitrixReport(
            mergedRows,
            merged,
            DAY_STORE_DEPARTAMENT,
        );
        const stored = buildStoredReport(
            USER_IDS,
            merged,
            storedFacts(mergedRows),
        );
        const countsOf = (report: ReportData[]) =>
            report.map(row => ({ id: row.id, kpi: row.kpi }));
        expect(countsOf(stored)).toEqual(countsOf(expected));
        const [anna] = stored;
        const count = (code: string): number | undefined =>
            anna.kpi.find(kpi => kpi.id === code)?.count;
        expect(count('call_done')).toBe(6);
        expect(count('call_done__ct__state')).toBe(1);
        expect(count('call_done__ct__commerc')).toBe(4);
        expect(count('call_done__ct__unset')).toBe(1);
        expect(count('call_done__ct__other')).toBeUndefined();
    });

    it('истории до периода нет (planned: null) — события посчитаны как обычно', () => {
        const facts = storedFacts(RECORDS.map(record => listRow(record)));
        const eventCells = (rows: ReportData[]) =>
            rows.map(row => row.kpi.filter(kpi => !kpi.id.includes('_due')));
        expect(
            eventCells(
                buildStoredReport(USER_IDS, plan, { ...facts, planned: null }),
            ),
        ).toEqual(eventCells(buildStoredReport(USER_IDS, plan, facts)));
    });

    it('сотрудник без строк — нули по всем колонкам', () => {
        const [anna] = buildStoredReport(USER_IDS, plan, {
            events: [],
            planned: [],
        });
        expect(anna.kpi.every(kpi => kpi.count === 0)).toBe(true);
        expect(anna.kpi.map(kpi => kpi.id)).toEqual(
            plan.columns.map(column => column.innerCode),
        );
    });
});
