import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import { ETimeZone } from '@lib/shared/lib/date';
import {
    lastPresentationDate,
    selectCallReport as selectIn,
    storyRecordsBefore as storyIn,
    toCallReport,
    toOrigin,
    toStoryItems,
    type CallReportSelectInput,
} from '../client-story-select.util';
import {
    CALL_AT,
    CALL_TYPE,
    CASE_RECORDS,
    DONE_ACTION,
    listRecord,
    PLAN_ACTION,
    PORTAL_TZ,
    PRESENTATION_DONE,
    REPORT_COMMENT,
} from './client-story.fixture';

const callAt = CALL_AT.getTime();

/** Выбор и хронология в поясе портала случая (Москва). */
const selectCallReport = (input: Omit<CallReportSelectInput, 'portalTz'>) =>
    selectIn({ ...input, portalTz: PORTAL_TZ });
const storyRecordsBefore = (
    records: readonly SalesListRecord[],
    at: number,
    exclude?: readonly (SalesListRecord | null)[],
) => storyIn(records, at, PORTAL_TZ, exclude);

describe('история клиента: запись этого звонка', () => {
    it('случай 30.11: отчёт «Состоялся» в 09:52:53, план «кп» в 09:52:54; вечерний план 29.11 и отчёт 12:24 — не этот звонок', () => {
        const selection = selectCallReport({
            records: CASE_RECORDS,
            callAt,
            callerId: '17',
        });
        expect(selection.report?.id).toBe('3');
        expect(selection.plan?.id).toBe('4');
        expect(toCallReport(selection)).toEqual({
            eventType: 'Холодный звонок',
            action: 'Состоялся',
            comment: REPORT_COMMENT,
            at: '30.11.2026 09:52',
            nextPlan: { eventType: 'Звонок', title: 'кп', date: '03.12.2026' },
        });
    });

    it('порядок записей в ответе списка не важен', () => {
        const selection = selectCallReport({
            records: [...CASE_RECORDS].reverse(),
            callAt,
        });
        expect([selection.report?.id, selection.plan?.id]).toEqual(['3', '4']);
    });

    it('только планы или отчёт до начала звонка — записи нет, поля нет', () => {
        const before = selectCallReport({
            records: CASE_RECORDS.slice(0, 2),
            callAt,
        });
        expect(before).toEqual({ report: null, plan: null });
        expect(toCallReport(before)).toBeUndefined();
        const plansOnly = selectCallReport({
            records: [CASE_RECORDS[1], CASE_RECORDS[3]],
            callAt,
        });
        expect(plansOnly.report).toBeNull();
    });

    it('отчёт чужого ответственного и отчёт позже суток — не этот звонок; действие не распознано — не отчёт', () => {
        const foreign = listRecord({
            id: '9',
            at: '30.11.2026 09:40:00',
            type: CALL_TYPE,
            action: DONE_ACTION,
            responsibleId: '99',
        });
        const late = listRecord({
            id: '10',
            at: '02.12.2026 09:40:00',
            type: CALL_TYPE,
            action: DONE_ACTION,
        });
        const unknownAction = {
            ...listRecord({
                id: '11',
                at: '30.11.2026 09:30:00',
                type: CALL_TYPE,
                action: DONE_ACTION,
            }),
            eventActionCode: null,
        };
        expect(
            selectCallReport({
                records: [foreign, late, unknownAction],
                callAt,
                callerId: '17',
            }).report,
        ).toBeNull();
    });

    it('план дальше минуты от отчёта — не «следом»: плана нет', () => {
        const report = CASE_RECORDS[2];
        const farPlan = listRecord({
            id: '12',
            at: '30.11.2026 09:55:00',
            type: CALL_TYPE,
            action: PLAN_ACTION,
            name: 'кп',
        });
        const selection = selectCallReport({
            records: [report, farPlan],
            callAt,
        });
        expect(selection.report?.id).toBe('3');
        expect(selection.plan).toBeNull();
        expect(toCallReport(selection)?.nextPlan).toBeUndefined();
    });

    it('комментарий отчёта обрезается до 300 знаков', () => {
        const long = listRecord({
            id: '13',
            at: '30.11.2026 09:40:00',
            type: CALL_TYPE,
            action: DONE_ACTION,
            comment: 'а'.repeat(400),
        });
        const comment = toCallReport(
            selectCallReport({ records: [long], callAt }),
        )?.comment;
        expect(comment).toBe(`${'а'.repeat(300)}…`);
    });
});

describe('история клиента: хронология до звонка', () => {
    it('случай 30.11: две записи до звонка, новые первыми; отчёт и план звонка не входят; начало — заявка с сайта', () => {
        const selection = selectCallReport({ records: CASE_RECORDS, callAt });
        const before = storyRecordsBefore(CASE_RECORDS, callAt, [
            selection.report,
            selection.plan,
        ]);
        expect(toStoryItems(before)).toEqual([
            {
                date: '29.11.2026',
                eventType: 'Холодный звонок',
                action: 'Запланирован',
                comment: null,
            },
            {
                date: '27.11.2026',
                eventType: 'Заявка с сайта',
                action: 'Запланирован',
                comment: null,
            },
        ]);
        expect(toOrigin(before)).toEqual({
            eventType: 'Заявка с сайта',
            date: '27.11.2026',
        });
        expect(lastPresentationDate(before)).toBeUndefined();
    });

    it('записи старше 60 дней не входят; в паспорт — 10 последних; комментарий до 200 знаков', () => {
        const records = Array.from({ length: 14 }, (_, index) =>
            listRecord({
                id: `s${index}`,
                at: `${String(index + 1).padStart(2, '0')}.11.2026 10:00:00`,
                type: CALL_TYPE,
                action: DONE_ACTION,
                comment: 'к'.repeat(250),
            }),
        );
        const old = listRecord({
            id: 'old',
            at: '30.09.2026 09:00:00',
            type: PRESENTATION_DONE,
            action: DONE_ACTION,
        });
        const before = storyRecordsBefore([...records, old], callAt);
        expect(before.map(item => item.record.id)).not.toContain('old');
        const items = toStoryItems(before);
        expect(items).toHaveLength(10);
        expect(items[0].date).toBe('14.11.2026');
        expect(items[9].date).toBe('05.11.2026');
        expect(items[0].comment).toBe(`${'к'.repeat(200)}…`);
        // Начало — самая старая запись окна, а не десятая.
        expect(toOrigin(before)?.date).toBe('01.11.2026');
        expect(lastPresentationDate(before)).toBeUndefined();
    });

    it('проведённая презентация в хронологии — дата последней; запланированная — не показ', () => {
        const planned = listRecord({
            id: 'p1',
            at: '27.11.2026 12:00:00',
            type: PRESENTATION_DONE,
            action: PLAN_ACTION,
        });
        const done = listRecord({
            id: 'p2',
            at: '28.11.2026 12:00:00',
            type: PRESENTATION_DONE,
            action: DONE_ACTION,
        });
        expect(
            lastPresentationDate(storyRecordsBefore([planned], callAt)),
        ).toBeUndefined();
        expect(
            lastPresentationDate(storyRecordsBefore([planned, done], callAt)),
        ).toBe('28.11.2026');
    });
});

describe('история клиента: даты списка — часы портала, а не сервера', () => {
    /** Звонок 08.12 в 10:39 по Москве; в тот же день клиенту уже звонили в 08:28. */
    const at = Date.parse('2026-12-08T10:39:00+03:00');
    const earlier = listRecord({
        id: 'e1',
        at: '08.12.2026 08:30:00',
        type: CALL_TYPE,
        action: DONE_ACTION,
        comment: 'не дозвонилась, перезвоню',
    });
    const own = listRecord({
        id: 'o1',
        at: '08.12.2026 10:42:10',
        type: CALL_TYPE,
        action: DONE_ACTION,
        comment: 'назначили показ',
    });

    it('отчёт о звонке двумя часами раньше — не этот звонок (сервер в UTC принимал его за этот)', () => {
        const selection = selectCallReport({
            records: [earlier, own],
            callAt: at,
        });
        expect(selection.report?.id).toBe('o1');
        expect(
            selectCallReport({ records: [earlier], callAt: at }).report,
        ).toBeNull();
    });

    it('запись за два часа до звонка входит в хронологию, отчёт после звонка — нет', () => {
        const before = storyRecordsBefore([earlier, own], at);
        expect(before.map(item => item.record.id)).toEqual(['e1']);
    });

    it('портал в Иркутске: те же часы на стене — другой момент', () => {
        const irkutskCall = Date.parse('2026-12-08T10:39:00+08:00');
        const selection = selectIn({
            records: [earlier, own],
            callAt: irkutskCall,
            portalTz: ETimeZone.ASIA_IRKUTSK,
        });
        expect(selection.report?.id).toBe('o1');
        // Тот же звонок, прочитанный московскими часами, отчёта не находит:
        // записи оказываются на пять часов позже.
        expect(
            selectIn({
                records: [earlier],
                callAt: irkutskCall,
                portalTz: ETimeZone.EUROPE_MOSCOW,
            }).report?.id,
        ).toBe('e1');
    });
});
