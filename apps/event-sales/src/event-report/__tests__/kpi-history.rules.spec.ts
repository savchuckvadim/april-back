import {
    isFirstDecisionCallInRound,
    KPI_NEW_CLIENT_REASON,
    latestFirst,
    newClientReason,
} from '../services/kpi-list/history/kpi-history.rules';
import type { KpiHistoryRecord } from '../services/kpi-list/history/kpi-history.types';

/**
 * Правила автоматических признаков по истории клиента в «ОП KPI»
 * (решения владельца 17.12.2026): «Взят в работу» — компания новая для
 * менеджера; «На решение» — первый звонок по решению в заходе после
 * последней доработки.
 */
const DAY = 24 * 60 * 60 * 1000;
const NOW = Date.UTC(2026, 11, 17, 9);
const ME = 10;
const OTHER = 20;

let nextId = 1;
const record = (over: Partial<KpiHistoryRecord> = {}): KpiHistoryRecord => ({
    id: nextId++,
    responsibleId: ME,
    at: NOW - DAY,
    eventType: 'call',
    action: 'done',
    workStatus: 'op_status_in_work',
    title: 'Звонок',
    ...over,
});

const reason = (
    records: KpiHistoryRecord[],
    over: Partial<{ pauseDays: number; companyInRefusal: boolean }> = {},
) =>
    newClientReason({
        records,
        managerId: ME,
        now: NOW,
        pauseDays: over.pauseDays ?? 90,
        companyInRefusal: over.companyInRefusal ?? false,
    });

describe('kpi-history.rules — «Взят в работу»: компания новая для менеджера', () => {
    it('последнюю запись сделал другой сотрудник — новая (передача клиента)', () => {
        expect(
            reason([
                record({ responsibleId: ME, at: NOW - 30 * DAY }),
                record({ responsibleId: OTHER, at: NOW - 2 * DAY }),
            ]),
        ).toBe(KPI_NEW_CLIENT_REASON.otherManager);
    });

    it('последняя запись своя — не новая, даже если раньше работал другой', () => {
        expect(
            reason([
                record({ responsibleId: OTHER, at: NOW - 30 * DAY }),
                record({ responsibleId: ME, at: NOW - 2 * DAY }),
            ]),
        ).toBeNull();
    });

    it('компания в отказе по статусу карточки — новая', () => {
        expect(reason([record()], { companyInRefusal: true })).toBe(
            KPI_NEW_CLIENT_REASON.refusal,
        );
    });

    it('последняя запись по компании — отказная — новая', () => {
        expect(
            reason([
                record({ at: NOW - 10 * DAY }),
                record({
                    at: NOW - 3 * DAY,
                    eventType: 'ev_fail',
                    workStatus: 'op_status_fail',
                }),
            ]),
        ).toBe(KPI_NEW_CLIENT_REASON.refusal);
    });

    it('записей не было паузу и дольше — новая; меньше — нет', () => {
        expect(reason([record({ at: NOW - 90 * DAY })])).toBe(
            KPI_NEW_CLIENT_REASON.pause,
        );
        expect(reason([record({ at: NOW - 89 * DAY })])).toBeNull();
    });

    it('пауза 0 — правило паузы выключено', () => {
        expect(
            reason([record({ at: NOW - 400 * DAY })], { pauseDays: 0 }),
        ).toBeNull();
    });

    it('по компании нет ни одной записи — новая', () => {
        expect(reason([])).toBe(KPI_NEW_CLIENT_REASON.noRecords);
    });

    it('последняя запись — по дате события, а не по порядку ответа', () => {
        const older = record({ responsibleId: OTHER, at: NOW - 5 * DAY });
        const newer = record({ responsibleId: ME, at: NOW - DAY });
        expect(reason([newer, older])).toBeNull();
        expect(latestFirst([older, newer])[0]).toBe(newer);
    });

    it('запись без ответственного — не «другой сотрудник»', () => {
        expect(reason([record({ responsibleId: null })])).toBeNull();
    });
});

const plan = (over: Partial<KpiHistoryRecord>): KpiHistoryRecord =>
    record({ action: 'plan', ...over });
const refinePlan = (at: number, responsibleId = OTHER) =>
    plan({ eventType: 'call', title: 'Доработка: Договор', at, responsibleId });
const decisionPlan = (at: number, responsibleId = ME) =>
    plan({
        eventType: 'call_in_progress',
        title: 'Звонок по решению',
        at,
        responsibleId,
    });

describe('kpi-history.rules — «На решение»: первый звонок по решению в заходе', () => {
    it('по сделке звонков по решению не было — первый', () => {
        expect(
            isFirstDecisionCallInRound([record({ eventType: 'call' })], ME),
        ).toBe(true);
    });

    it('повторный в том же заходе — не первый', () => {
        expect(
            isFirstDecisionCallInRound([decisionPlan(NOW - 3 * DAY)], ME),
        ).toBe(false);
    });

    it('после доработки снова на решение — первый', () => {
        expect(
            isFirstDecisionCallInRound(
                [decisionPlan(NOW - 10 * DAY), refinePlan(NOW - 5 * DAY)],
                ME,
            ),
        ).toBe(true);
    });

    it('доработка была раньше прошлого звонка по решению — повтор', () => {
        expect(
            isFirstDecisionCallInRound(
                [refinePlan(NOW - 10 * DAY), decisionPlan(NOW - 5 * DAY)],
                ME,
            ),
        ).toBe(false);
    });

    it('переданная сделка: звонок по решению назначал прежний менеджер — у нового первый', () => {
        expect(
            isFirstDecisionCallInRound(
                [decisionPlan(NOW - 3 * DAY, OTHER)],
                ME,
            ),
        ).toBe(true);
    });

    it('обычный план «Звонок» без пометки доработки заход не открывает', () => {
        expect(
            isFirstDecisionCallInRound(
                [
                    decisionPlan(NOW - 10 * DAY),
                    plan({ eventType: 'call', title: 'Звонок', at: NOW - DAY }),
                ],
                ME,
            ),
        ).toBe(false);
    });

    it('перенос звонка по решению — не назначение', () => {
        expect(
            isFirstDecisionCallInRound(
                [
                    record({
                        eventType: 'call_in_progress',
                        action: 'pound',
                        at: NOW - DAY,
                    }),
                ],
                ME,
            ),
        ).toBe(true);
    });
});
