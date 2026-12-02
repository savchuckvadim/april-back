import { CallReportSettingsService } from '../services/call-report-settings.service';

/**
 * Разметка говорящих в настройках конвейера: по умолчанию выключена (лишний
 * вызов модели на звонок), включается только явно на портале.
 */

function makeService(portal: Record<string, unknown> | null) {
    return new CallReportSettingsService(
        { getByDomain: jest.fn().mockResolvedValue(portal) } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                aiAnalyticsDefinitions: '',
                aiAnalyticsModelParams: '',
            }),
        } as never,
    );
}

describe('CallReportSettingsService: speakerLabelsEnabled', () => {
    it('без настроек портала и в глобальных — выключена', async () => {
        const service = makeService(null);

        expect(
            (await service.resolve('gsr.bitrix24.ru')).speakerLabelsEnabled,
        ).toBe(false);
        expect(service.globals().speakerLabelsEnabled).toBe(false);
    });

    it('на портале не задана (null) — выключена', async () => {
        const service = makeService({ speakerLabelsEnabled: null });

        expect(
            (await service.resolve('gsr.bitrix24.ru')).speakerLabelsEnabled,
        ).toBe(false);
    });

    it('включена на портале — включена', async () => {
        const service = makeService({ speakerLabelsEnabled: true });

        expect(
            (await service.resolve('gsr.bitrix24.ru')).speakerLabelsEnabled,
        ).toBe(true);
    });
});
