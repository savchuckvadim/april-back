import { DigestRefreshSettingsReader } from '../services/digest-refresh-settings.reader';

const reader = (settings: Record<string, unknown>[]) =>
    new DigestRefreshSettingsReader({
        listByAppCode: jest.fn(() =>
            Promise.resolve(
                settings.map((values, index) => ({
                    domain: `p${index}.bitrix24.ru`,
                    settings: values,
                })),
            ),
        ),
        resolve: jest.fn(() =>
            Promise.resolve({
                reportDayStoreMode: settings[0]?.report_day_store_mode,
                digestRefreshIntervalMin:
                    settings[0]?.digest_refresh_interval_min,
            }),
        ),
    } as never);

describe('DigestRefreshSettingsReader', () => {
    it('в расписании только режим on с интервалом больше 0; по умолчанию 15', async () => {
        const result = await reader([
            { report_day_store_mode: 'on' },
            { report_day_store_mode: 'on', digest_refresh_interval_min: 0 },
            { report_day_store_mode: 'shadow' },
            { digest_refresh_interval_min: 30 },
            { report_day_store_mode: 'on', digest_refresh_interval_min: 500 },
        ]).schedules();
        expect(result).toEqual([
            { domain: 'p0.bitrix24.ru', intervalMin: 15 },
            { domain: 'p4.bitrix24.ru', intervalMin: 120 },
        ]);
    });

    it('интервал портала: не on — 0; on — значение; сбой чтения — 0', async () => {
        expect(
            await reader([{ report_day_store_mode: 'on' }]).intervalOfDomain(
                'x',
            ),
        ).toBe(15);
        expect(
            await reader([{ report_day_store_mode: 'off' }]).intervalOfDomain(
                'x',
            ),
        ).toBe(0);
        const broken = new DigestRefreshSettingsReader({
            resolve: jest.fn(() => Promise.reject(new Error('база'))),
        } as never);
        expect(await broken.intervalOfDomain('x')).toBe(0);
    });
});
