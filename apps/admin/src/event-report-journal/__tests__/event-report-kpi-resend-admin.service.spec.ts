import {
    BadRequestException,
    ConflictException,
    NotFoundException,
} from '@nestjs/common';
import { JobNames, QueueDispatcherService, QueueNames } from '@lib/queue';
import {
    EVENT_REPORT_FAILURE_STAGE,
    EventReportJournalStore,
    KPI_RESEND_MODE,
    KPI_RESEND_STATUS,
    KpiResendStore,
} from '@lib/event-report-flow';
import { FakeRedis } from '@lib/event-report-flow/__tests__/fake-redis.fixture';
import { makeMemoryStatuses } from '@lib/event-report-flow/__tests__/status.fixture';
import {
    JOURNAL_DOMAIN as DOMAIN,
    JOURNAL_OPERATION_ID as OP,
    makeJournalDraft,
} from '@lib/event-report-flow/__tests__/journal-draft.fixture';
import { EventReportKpiResendAdminService } from '../services/event-report-kpi-resend-admin.service';
import { EVENT_REPORT_JOURNAL_MESSAGE } from '../lib/event-report-journal.messages';

/**
 * «Дослать KPI» — сторона админки: проверка отчёта и подтверждения,
 * задание воркеру event-sales, состояние на опросе. В Битрикс не пишет.
 */
const setup = async (failed = true) => {
    const redis = new FakeRedis();
    const statuses = makeMemoryStatuses();
    const journal = new EventReportJournalStore(redis.asService());
    const states = new KpiResendStore(redis.asService());
    const dispatch = jest.fn(() => Promise.resolve({}));
    const service = new EventReportKpiResendAdminService(
        journal,
        statuses,
        states,
        { dispatch } as unknown as QueueDispatcherService,
    );
    await journal.recordQueued(
        makeJournalDraft(),
        new Date().toISOString(),
        null,
    );
    if (failed) {
        await journal.markFailed(DOMAIN, OP, {
            at: new Date().toISOString(),
            stage: EVENT_REPORT_FAILURE_STAGE.write,
            screen: 'часть могла сохраниться',
            journal: 'status code 500',
        });
    }
    return { states, dispatch, service };
};

const start = (
    service: EventReportKpiResendAdminService,
    mode: (typeof KPI_RESEND_MODE)[keyof typeof KPI_RESEND_MODE],
    confirm?: boolean,
) =>
    service.start({
        domain: DOMAIN,
        operationId: OP,
        mode,
        confirm,
        requestedBy: 'vadim',
    });

describe('EventReportKpiResendAdminService', () => {
    it('предпросмотр: «в очереди» и задание воркеру event-sales в свою очередь', async () => {
        const { dispatch, service } = await setup();

        const state = await start(service, KPI_RESEND_MODE.preview);

        expect(state).toMatchObject({
            domain: DOMAIN,
            operationId: OP,
            mode: KPI_RESEND_MODE.preview,
            status: KPI_RESEND_STATUS.queued,
            requestedBy: 'vadim',
            result: null,
        });
        expect(dispatch).toHaveBeenCalledWith(
            QueueNames.EVENT_SALES_REPORT_KPI_RESEND,
            JobNames.EVENT_SALES_REPORT_KPI_RESEND,
            {
                domain: DOMAIN,
                operationId: OP,
                mode: 'preview',
                requestedBy: 'vadim',
            },
            `${DOMAIN}:${OP}:kpi-preview`,
            expect.objectContaining({ attempts: 1, removeOnComplete: true }),
        );
    });

    it('запись без подтверждения — отказ, задание не ставится', async () => {
        const { dispatch, service } = await setup();

        await expect(start(service, KPI_RESEND_MODE.write)).rejects.toThrow(
            new BadRequestException(EVENT_REPORT_JOURNAL_MESSAGE.kpiConfirm),
        );
        await expect(
            start(service, KPI_RESEND_MODE.write, false),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('запись с подтверждением — задание шага «запись»', async () => {
        const { dispatch, service } = await setup();

        await start(service, KPI_RESEND_MODE.write, true);

        expect(dispatch).toHaveBeenCalledWith(
            QueueNames.EVENT_SALES_REPORT_KPI_RESEND,
            JobNames.EVENT_SALES_REPORT_KPI_RESEND,
            expect.objectContaining({ mode: 'write' }),
            `${DOMAIN}:${OP}:kpi-write`,
            expect.any(Object),
        );
    });

    it('второе нажатие, пока первый запуск идёт, — его состояние, второго задания нет', async () => {
        const { states, dispatch, service } = await setup();
        const first = await start(service, KPI_RESEND_MODE.preview);
        await states.write({ ...first, status: KPI_RESEND_STATUS.running });

        const second = await start(service, KPI_RESEND_MODE.preview);

        expect(second.status).toBe(KPI_RESEND_STATUS.running);
        expect(dispatch).toHaveBeenCalledTimes(1);
    });

    it('отчёт сейчас выполняется — отказ: досылка задвоила бы его строки', async () => {
        const { dispatch, service } = await setup(false);

        await expect(start(service, KPI_RESEND_MODE.preview)).rejects.toThrow(
            new ConflictException(EVENT_REPORT_JOURNAL_MESSAGE.kpiActive),
        );
        expect(dispatch).not.toHaveBeenCalled();
    });

    it('отчёта нет в журнале — 404; состояния нет — 404', async () => {
        const { service } = await setup();

        await expect(
            service.start({
                domain: DOMAIN,
                operationId: 'op-unknown',
                mode: KPI_RESEND_MODE.preview,
                requestedBy: null,
            }),
        ).rejects.toBeInstanceOf(NotFoundException);
        await expect(
            service.state(DOMAIN, OP, KPI_RESEND_MODE.write),
        ).rejects.toBeInstanceOf(NotFoundException);
    });
});
