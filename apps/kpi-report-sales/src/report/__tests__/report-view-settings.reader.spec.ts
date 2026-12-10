import { EnumPortalAppCode } from '@lib/portal-lib/store/app-settings';
import type { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { ReportViewSettingsReader } from '../services/report-view-settings.reader';

/** Настройки вида отчёта, меняющие состав колонок: только настоящее «да» включает. */
describe('ReportViewSettingsReader', () => {
    const readerWith = (values: Record<string, unknown>) => {
        const appSettings = { resolve: jest.fn().mockResolvedValue(values) };
        return {
            reader: new ReportViewSettingsReader(
                appSettings as unknown as PortalAppSettingsService,
            ),
            appSettings,
        };
    };

    it('читает оба флага из настроек kpi-sales портала', async () => {
        const { reader, appSettings } = readerWith({
            reportViewDueEnabled: true,
            reportViewDecisionCalls: true,
        });

        await expect(reader.read('a.bitrix24.ru')).resolves.toEqual({
            dueEnabled: true,
            decisionCallsEnabled: true,
        });
        expect(appSettings.resolve).toHaveBeenCalledWith(
            'a.bitrix24.ru',
            EnumPortalAppCode.kpiSales,
        );
    });

    it('незаданное и чужой тип — выключено', async () => {
        const { reader } = readerWith({ reportViewDecisionCalls: 'да' });

        await expect(reader.read('a.bitrix24.ru')).resolves.toEqual({
            dueEnabled: false,
            decisionCallsEnabled: false,
        });
    });
});
