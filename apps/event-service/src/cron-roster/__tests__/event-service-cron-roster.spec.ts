import {
    EnumPortalAppCode,
    PortalAppSettingsRecord,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { CronJobName } from '../../deals-schedule/deals-schedule.const';
import { SERVICE_SIGNALS_CRON_NAME } from '../../service-signals/consts/service-signals.const';
import { EventServiceCronRosterService } from '../event-service-cron-roster.service';

const GSR = 'gsr.bitrix24.ru';
const OTHER = 'service-test.bitrix24.ru';

const row = (
    domain: string,
    settings: Record<string, unknown>,
): PortalAppSettingsRecord => ({
    portalId: 1,
    domain,
    appCode: EnumPortalAppCode.eventService,
    settings,
    updatedAt: null,
});

const roster = (rows: PortalAppSettingsRecord[]) =>
    new EventServiceCronRosterService({
        listByAppCode: () => Promise.resolve(rows),
    } as unknown as PortalAppSettingsService).resolve();

describe('кроны отдела сервиса в стартовом отчёте', () => {
    it('описаны все', async () => {
        const described = await roster([]);
        expect([...described.keys()].sort()).toEqual(
            [SERVICE_SIGNALS_CRON_NAME, ...Object.values(CronJobName)].sort(),
        );
        for (const { purpose } of described.values()) {
            expect(purpose).not.toBe('');
        }
    });

    it('настроек нет — прежние расписания только на gsr, сигналы нигде', async () => {
        const described = await roster([]);
        for (const name of Object.values(CronJobName)) {
            expect(described.get(name)?.portals).toEqual([{ domain: GSR }]);
        }
        expect(described.get(SERVICE_SIGNALS_CRON_NAME)?.portals).toEqual([]);
    });

    it('сигналы: видно, где ещё идёт пробный режим', async () => {
        const described = await roster([
            row(OTHER, { signals_enabled: true }),
            row(GSR, { signals_enabled: true, signals_dry_run: false }),
        ]);
        expect(described.get(SERVICE_SIGNALS_CRON_NAME)?.portals).toEqual([
            { domain: GSR },
            { domain: OTHER, note: 'пробный режим, без записи' },
        ]);
    });
});
