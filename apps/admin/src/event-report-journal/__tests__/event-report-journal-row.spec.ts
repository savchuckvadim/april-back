import {
    EVENT_REPORT_FAILURE_STAGE,
    EVENT_REPORT_FAILURE_STAGE_LABEL,
    EVENT_REPORT_RETRY_SOURCE,
    EnumEventFlowStatus,
    EventFlowOperationDto,
    EventReportJournalEntry,
} from '@lib/event-report-flow';
import { makeJournalDraft } from '@lib/event-report-flow/__tests__/journal-draft.fixture';
import {
    REPORT_ACTIVITY,
    reportActivityOf,
    toJournalRow,
} from '../lib/event-report-journal-row';

const entry = (
    over: Partial<EventReportJournalEntry> = {},
): EventReportJournalEntry => ({
    ...makeJournalDraft(),
    outcome: {
        status: EnumEventFlowStatus.FAILED,
        at: '2026-12-04T08:09:47.000Z',
        startedAt: '2026-12-04T08:09:45.000Z',
    },
    lastFailure: {
        at: '2026-12-04T08:09:47.000Z',
        stage: EVENT_REPORT_FAILURE_STAGE.read,
        screen: 'Битрикс не ответил — отчёт не записан.',
        journal: 'status code 500',
    },
    retries: [],
    ...over,
});

describe('toJournalRow — строка «Отчёты с ошибкой»', () => {
    it('время, портал, сотрудник, клиент, дело, этап словами, оба текста', () => {
        expect(toJournalRow(entry())).toEqual({
            failedAt: '2026-12-04T08:09:47.000Z',
            receivedAt: '2026-12-04T08:09:44.000Z',
            domain: 'garantservisvoronezh.bitrix24.ru',
            operationId: makeJournalDraft().operationId,
            sender: makeJournalDraft().sender,
            client: makeJournalDraft().client,
            stage: EVENT_REPORT_FAILURE_STAGE.read,
            stageLabel: EVENT_REPORT_FAILURE_STAGE_LABEL.read,
            error: 'Битрикс не ответил — отчёт не записан.',
            errorDetail: 'status code 500',
            status: EnumEventFlowStatus.FAILED,
            retries: 0,
            lastRetry: null,
            lastRetryOutcome: null,
        });
    });

    it('повторяли — число повторов, последний и его итог', () => {
        const retry = {
            at: '2026-12-04T09:00:00.000Z',
            source: EVENT_REPORT_RETRY_SOURCE.admin,
            by: 'vadim',
        };
        const row = toJournalRow(
            entry({
                retries: [retry],
                outcome: {
                    status: EnumEventFlowStatus.DONE,
                    at: '2026-12-04T09:00:05.000Z',
                    startedAt: '2026-12-04T09:00:01.000Z',
                },
            }),
        );

        expect(row).toMatchObject({
            retries: 1,
            lastRetry: retry,
            lastRetryOutcome: EnumEventFlowStatus.DONE,
        });
    });

    it('этапы словами: «ничего не записано» и «часть могла сохраниться»', () => {
        expect(EVENT_REPORT_FAILURE_STAGE_LABEL.read).toContain(
            'ничего не записано',
        );
        expect(EVENT_REPORT_FAILURE_STAGE_LABEL.write).toContain(
            'часть могла сохраниться',
        );
        expect(
            toJournalRow(
                entry({
                    lastFailure: {
                        at: '2026-12-04T08:09:47.000Z',
                        stage: null,
                        screen: 'Очередь портала перегружена',
                        journal: 'слот не освободился',
                    },
                }),
            ).stageLabel,
        ).toContain('не на записи в Битрикс');
    });
});

describe('reportActivityOf — где сейчас отчёт', () => {
    const NOW = new Date('2026-12-04T12:00:00.000Z');
    const live = (status: EnumEventFlowStatus) =>
        ({ status }) as EventFlowOperationDto;

    it('живой статус важнее журнала', () => {
        expect(
            reportActivityOf(entry(), live(EnumEventFlowStatus.RUNNING), NOW),
        ).toBe(REPORT_ACTIVITY.active);
        expect(
            reportActivityOf(entry(), live(EnumEventFlowStatus.DONE), NOW),
        ).toBe(REPORT_ACTIVITY.done);
    });

    it('статус истёк — решает журнал; «в работе» дольше часа без статуса — завис, можно повторить', () => {
        expect(reportActivityOf(entry(), null, NOW)).toBe(
            REPORT_ACTIVITY.failed,
        );
        const stuck = entry({
            outcome: {
                status: EnumEventFlowStatus.RUNNING,
                at: '2026-12-04T08:09:45.000Z',
                startedAt: '2026-12-04T08:09:45.000Z',
            },
        });
        expect(reportActivityOf(stuck, null, NOW)).toBe(REPORT_ACTIVITY.failed);
        expect(
            reportActivityOf(stuck, null, new Date('2026-12-04T08:30:00.000Z')),
        ).toBe(REPORT_ACTIVITY.active);
    });
});
