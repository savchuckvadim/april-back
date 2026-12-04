import { Logger } from '@nestjs/common';
import { Job } from 'bull';
import {
    EventReportJournalStore,
    KPI_RESEND_MODE,
    KPI_RESEND_STATUS,
    KpiResendJobData,
    KpiResendMode,
    KpiResendResult,
    KpiResendState,
    KpiResendStore,
} from '@lib/event-report-flow';
import {
    EVENT_REPORT_BITRIX_STAGE,
    EventReportBitrixError,
} from '../../lib/event-report-bitrix.error';
import { KPI_RESEND_MESSAGE } from '../kpi-resend.error';
import { EventReportKpiResendProcessor } from '../kpi-resend.processor';
import { EventReportKpiResendUseCase } from '../kpi-resend.use-case';
import { DOMAIN, OP, makeEntry } from './kpi-resend.fixture';

const RESULT: KpiResendResult = {
    mode: KPI_RESEND_MODE.preview,
    eventAt: '2026-12-04T08:09:45.000Z',
    link: 'CO_187019',
    rows: [],
    toWrite: 4,
    existing: 0,
    nearby: [],
    warnings: [],
};

const job = (mode: KpiResendMode = KPI_RESEND_MODE.preview) =>
    ({
        data: { domain: DOMAIN, operationId: OP, mode, requestedBy: 'vadim' },
    }) as unknown as Job<KpiResendJobData>;

const make = (entry = makeEntry() as ReturnType<typeof makeEntry> | null) => {
    const saved: KpiResendState[] = [];
    const states = {
        write: jest.fn((state: KpiResendState) => {
            saved.push(state);
            return Promise.resolve(state);
        }),
    };
    const run = jest.fn().mockResolvedValue(RESULT);
    const processor = new EventReportKpiResendProcessor(
        {
            read: jest.fn().mockResolvedValue(entry),
        } as unknown as EventReportJournalStore,
        states as unknown as KpiResendStore,
        { run } as unknown as EventReportKpiResendUseCase,
    );
    return { processor, saved, run };
};

describe('EventReportKpiResendProcessor', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('«идёт», затем «готово» с итогом — по отчёту из журнала', async () => {
        const { processor, saved, run } = make();

        await processor.handle(job());

        expect(run).toHaveBeenCalledWith(
            expect.objectContaining({ operationId: OP }),
            KPI_RESEND_MODE.preview,
        );
        expect(saved.map(state => state.status)).toEqual([
            KPI_RESEND_STATUS.running,
            KPI_RESEND_STATUS.done,
        ]);
        expect(saved[1]).toMatchObject({
            domain: DOMAIN,
            operationId: OP,
            mode: KPI_RESEND_MODE.preview,
            requestedBy: 'vadim',
            error: null,
            result: RESULT,
        });
    });

    it('отчёта в журнале нет — «не выполнено» словами, воркер не падает', async () => {
        const { processor, saved, run } = make(null);

        await expect(processor.handle(job())).resolves.toBeUndefined();

        expect(run).not.toHaveBeenCalled();
        expect(saved[1]).toMatchObject({
            status: KPI_RESEND_STATUS.failed,
            error: KPI_RESEND_MESSAGE.notFound,
            result: null,
        });
    });

    it('сбой чтения карточек — «ничего не записано», техническая причина отдельно', async () => {
        const { processor, saved, run } = make();
        run.mockRejectedValueOnce(
            new EventReportBitrixError(
                EVENT_REPORT_BITRIX_STAGE.read,
                new Error('Request failed with status code 500'),
            ),
        );

        await processor.handle(job(KPI_RESEND_MODE.write));

        expect(saved[1]).toMatchObject({
            status: KPI_RESEND_STATUS.failed,
            mode: KPI_RESEND_MODE.write,
            error: KPI_RESEND_MESSAGE.read,
            errorDetail: expect.stringContaining('status code 500') as string,
        });
    });
});
