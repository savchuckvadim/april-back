import { DayStoreModeReader } from '../services/day-store-mode.reader';

const record = (domain: string, settings: Record<string, unknown>) => ({
    domain,
    settings,
});

describe('DayStoreModeReader.topUpSchedules', () => {
    it('порталы только в режиме on, интервал — из настройки (пусто — 10, 0 — выкл., в пределах 5–60)', async () => {
        const appSettings = {
            listByAppCode: jest.fn(() =>
                Promise.resolve([
                    record('a.bitrix24.ru', { report_day_store_mode: 'on' }),
                    record('b.bitrix24.ru', {
                        report_day_store_mode: 'on',
                        report_day_store_top_up_interval_min: 0,
                    }),
                    record('c.bitrix24.ru', {
                        report_day_store_mode: 'on',
                        report_day_store_top_up_interval_min: 1,
                    }),
                    record('d.bitrix24.ru', {
                        report_day_store_mode: 'shadow',
                    }),
                    record('e.bitrix24.ru', {}),
                ]),
            ),
        };
        const reader = new DayStoreModeReader(appSettings as never);
        expect(await reader.topUpSchedules()).toEqual([
            { domain: 'a.bitrix24.ru', intervalMin: 10 },
            { domain: 'b.bitrix24.ru', intervalMin: 0 },
            { domain: 'c.bitrix24.ru', intervalMin: 5 },
        ]);
    });
});
