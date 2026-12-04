import { EVENT_REPORT_JOURNAL_TTL_SECONDS } from '../../journal/event-report-journal.const';
import { KpiResendStore } from '../kpi-resend.store';
import {
    KPI_RESEND_MODE,
    KPI_RESEND_STATUS,
    KpiResendState,
    kpiResendJobId,
} from '../kpi-resend.types';
import { FakeRedis } from '../../__tests__/fake-redis.fixture';

const state = (over: Partial<KpiResendState> = {}): KpiResendState => ({
    domain: 'gsr.bitrix24.ru',
    operationId: 'op-1',
    mode: KPI_RESEND_MODE.preview,
    status: KPI_RESEND_STATUS.queued,
    requestedBy: 'vadim',
    updatedAt: '2026-12-04T09:00:00.000Z',
    error: null,
    errorDetail: null,
    result: null,
    ...over,
});

describe('KpiResendStore', () => {
    it('состояние шага живёт столько же, сколько журнал, и у шагов — свои ключи', async () => {
        const redis = new FakeRedis();
        const store = new KpiResendStore(redis.asService());

        await store.write(state());
        await store.write(
            state({
                mode: KPI_RESEND_MODE.write,
                status: KPI_RESEND_STATUS.done,
            }),
        );

        expect(
            (
                await store.read(
                    'gsr.bitrix24.ru',
                    'op-1',
                    KPI_RESEND_MODE.preview,
                )
            )?.status,
        ).toBe(KPI_RESEND_STATUS.queued);
        expect(
            (await store.read('gsr.bitrix24.ru', 'op-1', KPI_RESEND_MODE.write))
                ?.status,
        ).toBe(KPI_RESEND_STATUS.done);
        expect([...redis.ttl.values()]).toEqual([
            EVENT_REPORT_JOURNAL_TTL_SECONDS,
            EVENT_REPORT_JOURNAL_TTL_SECONDS,
        ]);
    });

    it('нет состояния — null', async () => {
        const store = new KpiResendStore(new FakeRedis().asService());

        expect(
            await store.read(
                'gsr.bitrix24.ru',
                'op-1',
                KPI_RESEND_MODE.preview,
            ),
        ).toBeNull();
    });

    it('id джоба — один на отчёт и шаг: второе нажатие Bull не добавит', () => {
        expect(
            kpiResendJobId('gsr.bitrix24.ru', 'op-1', KPI_RESEND_MODE.write),
        ).toBe('gsr.bitrix24.ru:op-1:kpi-write');
    });
});
