import { CallReportSettingsService } from '../services/call-report-settings.service';

/**
 * Правила разбора портала в настройках конвейера (02.12.2026): по умолчанию
 * их нет — задание модели и разбор прежние; включаются только явно на
 * портале.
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

describe('CallReportSettingsService: analysisRules', () => {
    it('без настроек портала и в глобальных — правил нет', async () => {
        const service = makeService(null);

        expect(
            (await service.resolve('gsr.bitrix24.ru')).analysisRules,
        ).toEqual([]);
        expect(service.globals().analysisRules).toEqual([]);
    });

    it('на портале не задано (null) — правил нет', async () => {
        const service = makeService({ analysisRules: null });

        expect(
            (await service.resolve('gsr.bitrix24.ru')).analysisRules,
        ).toEqual([]);
    });

    it('включены на портале — те же коды; правка результата не задевает настройки', async () => {
        const portal = { analysisRules: ['cold_demo'] };
        const service = makeService(portal);

        const settings = await service.resolve(
            'garantservisvoronezh.bitrix24.ru',
        );
        expect(settings.analysisRules).toEqual(['cold_demo']);
        settings.analysisRules.pop();
        expect(portal.analysisRules).toEqual(['cold_demo']);
    });
});
