import {
    KPI_SHEET_BUSY_RETRY,
    KPI_SHEET_JOB_NAME,
    KPI_SHEET_QUEUE,
    type KpiSheetWriteJob,
} from '@lib/kpi-sheet';
import { KpiSheetDeferral } from '../services/kpi-sheet-deferral.service';

const DOMAIN = 'alfacentr.bitrix24.ru';
const NOW = new Date('2026-12-20T22:00:00.000Z');
const DAYS = ['2026-12-19', '2026-12-20'];
const BASE_ID =
    'kpi-google-sheet:nightly:alfacentr.bitrix24.ru:2026-12-19:2026-12-20:2026-12-21';

const job = (retry?: number): KpiSheetWriteJob => ({
    kind: 'write',
    domain: DOMAIN,
    reason: 'nightly',
    from: '2026-12-19',
    to: '2026-12-20',
    stamp: '2026-12-21',
    ...(retry === undefined ? {} : { retry }),
});

const setup = () => {
    const dispatcher = { dispatch: jest.fn(() => Promise.resolve()) };
    const portals = { requirePortalId: jest.fn(() => Promise.resolve(5n)) };
    const states = { failed: jest.fn(() => Promise.resolve()) };
    const deferral = new KpiSheetDeferral(
        dispatcher as never,
        portals as never,
        states as never,
    );
    const error = jest
        .spyOn(
            (deferral as unknown as { logger: { error: () => void } }).logger,
            'error',
        )
        .mockImplementation(() => undefined);
    jest.spyOn(
        (deferral as unknown as { logger: { warn: () => void } }).logger,
        'warn',
    ).mockImplementation(() => undefined);
    return { deferral, dispatcher, states, error };
};

describe('KpiSheetDeferral', () => {
    it('первый отказ — та же джоба через 5 минут, свой jobId повтора', async () => {
        const { deferral, dispatcher, states } = setup();
        await deferral.defer(job(), DAYS, 'портал занят', NOW);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            KPI_SHEET_QUEUE,
            KPI_SHEET_JOB_NAME,
            { ...job(), retry: 1 },
            `${BASE_ID}:retry-1`,
            expect.objectContaining({ delay: KPI_SHEET_BUSY_RETRY.delayMs }),
        );
        expect(KPI_SHEET_BUSY_RETRY.delayMs).toBe(5 * 60 * 1000);
        expect(states.failed).not.toHaveBeenCalled();
    });

    it('третий повтор ещё ставится; после трёх — ошибка «портал занят» у дней и тревога', async () => {
        const { deferral, dispatcher, states, error } = setup();
        await deferral.defer(job(2), DAYS, 'портал занят', NOW);
        expect(dispatcher.dispatch).toHaveBeenCalledWith(
            KPI_SHEET_QUEUE,
            KPI_SHEET_JOB_NAME,
            { ...job(), retry: 3 },
            `${BASE_ID}:retry-3`,
            expect.anything(),
        );
        dispatcher.dispatch.mockClear();
        await deferral.defer(job(3), DAYS, 'хранилище перечитывается', NOW);
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        expect(states.failed).toHaveBeenCalledTimes(2);
        expect(states.failed).toHaveBeenCalledWith(
            5n,
            '2026-12-19',
            expect.stringMatching(
                /^Портал занят .* Запись повторялась 3 раза через 5 мин и не прошла \(хранилище перечитывается\) — запишите дни ещё раз кнопкой «Записать сейчас»\.$/,
            ),
            NOW,
        );
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('после 3 повторов'),
            { telegram: true, domain: DOMAIN },
        );
    });

    it('дочитка не удалась после повторов — ошибка «дочитка не удалась» у дней задачи и тревога', async () => {
        const { deferral, dispatcher, states, error } = setup();
        await deferral.defer(
            job(3),
            ['2026-12-19'],
            'дочитка (events) — partial',
            NOW,
            'store_top_up_failed',
        );
        expect(dispatcher.dispatch).not.toHaveBeenCalled();
        expect(states.failed).toHaveBeenCalledWith(
            5n,
            '2026-12-19',
            expect.stringMatching(
                /^Дочитка хранилища показателей не удалась.*не прошла \(дочитка \(events\) — partial\)/,
            ),
            NOW,
        );
        expect(error).toHaveBeenCalledWith(expect.any(String), {
            telegram: true,
            domain: DOMAIN,
        });
    });
});
