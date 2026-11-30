import {
    ANALYZE_JOB_OPTS,
    analyzeJobOptions,
} from '../queue/call-report-analyze-job.options';

/** Опции задания стадии ANALYZE: ретраи как у транскрибации, таймаут — из env, если задан. */
describe('analyzeJobOptions', () => {
    const saved = process.env.CALL_REPORT_JOB_TIMEOUT_MS;
    afterEach(() => {
        if (saved === undefined) delete process.env.CALL_REPORT_JOB_TIMEOUT_MS;
        else process.env.CALL_REPORT_JOB_TIMEOUT_MS = saved;
    });

    it('без env — две попытки, пауза минута, без таймаута', () => {
        delete process.env.CALL_REPORT_JOB_TIMEOUT_MS;

        expect(analyzeJobOptions()).toEqual({
            attempts: 2,
            backoff: { type: 'fixed', delay: 60_000 },
            removeOnComplete: true,
            removeOnFail: true,
        });
        expect(analyzeJobOptions()).toEqual(ANALYZE_JOB_OPTS);
    });

    it('таймаут из env добавляется к опциям', () => {
        process.env.CALL_REPORT_JOB_TIMEOUT_MS = '900000';

        expect(analyzeJobOptions()).toEqual({
            ...ANALYZE_JOB_OPTS,
            timeout: 900_000,
        });
    });

    it.each(['0', '-5', 'abc', ''])(
        'негодный таймаут «%s» игнорируется',
        raw => {
            process.env.CALL_REPORT_JOB_TIMEOUT_MS = raw;

            expect(analyzeJobOptions()).toEqual(ANALYZE_JOB_OPTS);
        },
    );
});
