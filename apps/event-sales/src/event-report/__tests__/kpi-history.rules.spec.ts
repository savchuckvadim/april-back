import {
    isFirstDecisionCallInRound,
    KPI_NEW_CLIENT_REASON,
    latestFirst,
    newClientReason,
} from '../services/kpi-list/history/kpi-history.rules';
import type { KpiHistoryRecord } from '../services/kpi-list/history/kpi-history.types';

/**
 * Правила автоматических признаков по истории клиента в «ОП KPI»
 * (решения владельца 17.12.2026, ревью): «Взят в работу» — компания новая
 * для менеджера по записям «состоялся»; «На решение» — первый звонок по
 * решению в заходе после последней доработки.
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
const failDone = (over: Partial<KpiHistoryRecord> = {}): KpiHistoryRecord =>
    record({ eventType: 'ev_fail', workStatus: 'op_status_fail', ...over });

const reason = (
    companyDone: KpiHistoryRecord[],
    over: Partial<{
        ownRecentDone: KpiHistoryRecord[];
        pauseDays: number;
        companyInRefusal: boolean;
    }> = {},
) =>
    newClientReason({
        companyDone,
        ownRecentDone: over.ownRecentDone ?? [],
        managerId: ME,
        now: NOW,
        pauseDays: over.pauseDays ?? 90,
        companyInRefusal: over.companyInRefusal ?? false,
    });

describe('kpi-history.rules — «Взят в работу»: компания новая для менеджера', () => {
    it('передача клиента: последнюю состоявшуюся запись сделал другой, своих нет — новая', () => {
        expect(
            reason([record({ responsibleId: OTHER, at: NOW - 2 * DAY })]),
        ).toBe(KPI_NEW_CLIENT_REASON.otherManager);
    });

    it('своя состоявшаяся запись моложе N дней — не новая, даже если последнюю сделал другой', () => {
        expect(
            reason([
                record({ responsibleId: ME, at: NOW - 30 * DAY }),
                record({ responsibleId: OTHER, at: NOW - 2 * DAY }),
            ]),
        ).toBeNull();
    });

    it('своя свежая запись найдена точной выборкой (в странице по компании её нет) — не новая', () => {
        expect(
            reason([record({ responsibleId: OTHER, at: NOW - 2 * DAY })], {
                ownRecentDone: [
                    record({ responsibleId: ME, at: NOW - 60 * DAY }),
                ],
            }),
        ).toBeNull();
    });

    it('свои недозвоны, планы и переносы не считаются: ни «своими записями», ни «последней»', () => {
        expect(
            reason(
                [
                    record({ responsibleId: OTHER, at: NOW - 10 * DAY }),
                    record({ action: 'act_noresult_fail', at: NOW - DAY }),
                ],
                {
                    ownRecentDone: [
                        record({ action: 'plan', at: NOW - 3 * DAY }),
                        record({ action: 'pound', at: NOW - 2 * DAY }),
                    ],
                },
            ),
        ).toBe(KPI_NEW_CLIENT_REASON.otherManager);
    });

    it('первый звонок — недозвон, второй состоялся: состоявшихся записей нет — новая', () => {
        expect(
            reason([], {
                ownRecentDone: [],
            }),
        ).toBe(KPI_NEW_CLIENT_REASON.noRecords);
    });

    it('компания в отказе по статусу карточки — новая всегда, и со своей свежей записью', () => {
        expect(
            reason([record({ at: NOW - 7 * DAY })], { companyInRefusal: true }),
        ).toBe(KPI_NEW_CLIENT_REASON.refusal);
    });

    it('свой клиент из отказа через неделю (последняя состоявшаяся — отказ) — новая', () => {
        expect(
            reason([failDone({ responsibleId: ME, at: NOW - 7 * DAY })]),
        ).toBe(KPI_NEW_CLIENT_REASON.refusal);
    });

    it('отказ раньше, а последняя состоявшаяся — уже в работе — не отказ', () => {
        expect(
            reason([
                failDone({ responsibleId: OTHER, at: NOW - 20 * DAY }),
                record({ responsibleId: ME, at: NOW - 3 * DAY }),
            ]),
        ).toBeNull();
    });

    it('по компании никто не работал N дней и дольше — новая; меньше — своя запись держит', () => {
        expect(reason([record({ at: NOW - 90 * DAY })])).toBe(
            KPI_NEW_CLIENT_REASON.pause,
        );
        expect(reason([record({ at: NOW - 89 * DAY })])).toBeNull();
    });

    it('N = 0: «давно без записей» не действует, свои записи не ограничивают', () => {
        expect(
            reason([record({ at: NOW - 400 * DAY })], { pauseDays: 0 }),
        ).toBeNull();
        expect(
            reason(
                [
                    record({ responsibleId: ME, at: NOW - 30 * DAY }),
                    record({ responsibleId: OTHER, at: NOW - 2 * DAY }),
                ],
                { pauseDays: 0 },
            ),
        ).toBe(KPI_NEW_CLIENT_REASON.otherManager);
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

    it('попеременная работа двух менеджеров: признак у каждого один раз, повторов нет', () => {
        const history: KpiHistoryRecord[] = [];
        const tagged: number[] = [];
        // A и B по очереди отчитываются по компании раз в два дня.
        for (let step = 0; step < 8; step += 1) {
            const managerId = step % 2 === 0 ? ME : OTHER;
            const now = NOW - (20 - step * 2) * DAY;
            const found = newClientReason({
                companyDone: history,
                ownRecentDone: history.filter(
                    item => item.responsibleId === managerId,
                ),
                managerId,
                now,
                pauseDays: 90,
                companyInRefusal: false,
            });
            if (found !== null) tagged.push(managerId);
            history.push(record({ responsibleId: managerId, at: now }));
        }
        expect(tagged).toEqual([ME, OTHER]);
    });
});

const plan = (over: Partial<KpiHistoryRecord>): KpiHistoryRecord =>
    record({ action: 'plan', ...over });
const refinePlan = (at: number, title = 'Доработка: Договор') =>
    plan({ eventType: 'call', title, at, responsibleId: OTHER });
const decisionPlan = (at: number, responsibleId = ME) =>
    plan({
        eventType: 'call_in_progress',
        title: 'Звонок по решению',
        at,
        responsibleId,
    });

const firstInRound = (
    dealPlans: KpiHistoryRecord[],
    ownDecisionPlans: KpiHistoryRecord[] = [],
) => isFirstDecisionCallInRound({ dealPlans, ownDecisionPlans, managerId: ME });

describe('kpi-history.rules — «На решение»: первый звонок по решению в заходе', () => {
    it('своих звонков по решению по сделке не было — первый', () => {
        expect(firstInRound([refinePlan(NOW - 5 * DAY)])).toBe(true);
    });

    it('повторный в том же заходе (свой план найден точной выборкой) — не первый', () => {
        expect(firstInRound([], [decisionPlan(NOW - 3 * DAY)])).toBe(false);
    });

    it('после доработки снова на решение — первый', () => {
        expect(
            firstInRound(
                [refinePlan(NOW - 5 * DAY)],
                [decisionPlan(NOW - 10 * DAY)],
            ),
        ).toBe(true);
    });

    it('доработка была раньше своего звонка по решению — повтор', () => {
        expect(
            firstInRound(
                [refinePlan(NOW - 10 * DAY), decisionPlan(NOW - 5 * DAY)],
                [decisionPlan(NOW - 5 * DAY)],
            ),
        ).toBe(false);
    });

    it('переданная сделка: звонок по решению назначал прежний менеджер — у нового первый', () => {
        expect(firstInRound([decisionPlan(NOW - 3 * DAY, OTHER)])).toBe(true);
    });

    it('план «Звонок» с названием «Доработка договора» — не доработка, заход не открывает', () => {
        expect(
            firstInRound(
                [refinePlan(NOW - DAY, 'Доработка договора')],
                [decisionPlan(NOW - 10 * DAY)],
            ),
        ).toBe(false);
    });

    it('доработка без имени («Доработка») — доработка', () => {
        expect(
            firstInRound(
                [refinePlan(NOW - DAY, 'Доработка')],
                [decisionPlan(NOW - 10 * DAY)],
            ),
        ).toBe(true);
    });

    it('перенос звонка по решению — не назначение', () => {
        expect(
            firstInRound([
                record({
                    eventType: 'call_in_progress',
                    action: 'pound',
                    at: NOW - DAY,
                }),
            ]),
        ).toBe(true);
    });
});
