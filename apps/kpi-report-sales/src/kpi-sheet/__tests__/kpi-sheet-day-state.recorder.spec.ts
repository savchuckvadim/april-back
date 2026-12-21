import { KpiSheetDayStateRecorder } from '../services/kpi-sheet-day-state.recorder';

const NOW = new Date('2026-12-21T00:30:00.000Z');
const EARLIER = new Date('2026-12-20T00:30:00.000Z');
const MARK = {
    at: NOW.toISOString(),
    updated: 1,
    appended: 2,
    ms: 900,
    requests: 4,
    viaProxy: false,
    spreadsheetId: '1-file',
    tabName: 'April: данные',
};

const setup = (previous: object | null) => {
    const syncs = {
        upsertDay: jest.fn(() => Promise.resolve()),
        setSheetWriteMark: jest.fn(() => Promise.resolve()),
        findDay: jest.fn(() => Promise.resolve(previous)),
    };
    return { recorder: new KpiSheetDayStateRecorder(syncs as never), syncs };
};

describe('KpiSheetDayStateRecorder', () => {
    it('записан — ok, момент записи = момент попытки, итог с целью', async () => {
        const { recorder, syncs } = setup(null);
        await recorder.written(5n, '2026-12-20', 20, MARK, NOW);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-20',
            'sheet',
            {
                status: 'ok',
                rowsCount: 20,
                syncedAt: NOW,
                attemptedAt: NOW,
                error: null,
            },
        );
        expect(syncs.setSheetWriteMark).toHaveBeenCalledWith(
            5n,
            '2026-12-20',
            MARK,
        );
    });

    it('не записан — ошибка и момент попытки; строки и момент удачной записи прежние, итог не трогается', async () => {
        const { recorder, syncs } = setup({ rowsCount: 18, syncedAt: EARLIER });
        await recorder.failed(5n, '2026-12-20', 'Нет доступа', NOW);
        expect(syncs.upsertDay).toHaveBeenCalledWith(
            5n,
            '2026-12-20',
            'sheet',
            {
                status: 'error',
                rowsCount: 18,
                syncedAt: EARLIER,
                attemptedAt: NOW,
                error: 'Нет доступа',
            },
        );
        expect(syncs.setSheetWriteMark).not.toHaveBeenCalled();
    });
});
