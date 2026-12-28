import {
    EnumPortalAppCode,
    PortalAppSettingsRecord,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    resolveServiceCronPortals,
    SERVICE_CRON_LEGACY_DOMAIN,
    ServiceCronSwitch,
} from '../service-cron-portals';
import { ServiceCronPortalsService } from '../service-cron-portals.service';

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

const SCHEDULES: readonly [ServiceCronSwitch, string][] = [
    ['dealStagesEnabled', 'deal_stages_enabled'],
    ['dealCheckEnabled', 'deal_check_enabled'],
    ['actsRefreshEnabled', 'acts_refresh_enabled'],
];

describe('порталы расписаний отдела сервиса', () => {
    it.each(SCHEDULES)(
        '%s: настроек нет — прежний порядок, только gsr',
        key => {
            expect(resolveServiceCronPortals([], key)).toEqual([
                SERVICE_CRON_LEGACY_DOMAIN,
            ]);
        },
    );

    it('сигналы без настройки не обрабатываются нигде, даже на gsr', () => {
        expect(resolveServiceCronPortals([], 'signalsEnabled')).toEqual([]);
        expect(
            resolveServiceCronPortals(
                [row(SERVICE_CRON_LEGACY_DOMAIN, {})],
                'signalsEnabled',
            ),
        ).toEqual([]);
    });

    it.each(SCHEDULES)(
        '%s: включено на другом портале — gsr остаётся',
        (key, code) => {
            expect(
                resolveServiceCronPortals([row(OTHER, { [code]: true })], key),
            ).toEqual([SERVICE_CRON_LEGACY_DOMAIN, OTHER]);
        },
    );

    it.each(SCHEDULES)(
        '%s: явное «выключено» на gsr останавливает расписание',
        (key, code) => {
            expect(
                resolveServiceCronPortals(
                    [row(SERVICE_CRON_LEGACY_DOMAIN, { [code]: false })],
                    key,
                ),
            ).toEqual([]);
        },
    );

    it('домен из базы в другом регистре не раздваивает портал', () => {
        const domain = SERVICE_CRON_LEGACY_DOMAIN.toUpperCase();
        expect(
            resolveServiceCronPortals(
                [row(domain, { deal_stages_enabled: true })],
                'dealStagesEnabled',
            ),
        ).toEqual([domain]);
        expect(
            resolveServiceCronPortals(
                [row(domain, { deal_stages_enabled: false })],
                'dealStagesEnabled',
            ),
        ).toEqual([]);
    });

    it('значение чужого типа — как не заданное', () => {
        expect(
            resolveServiceCronPortals(
                [
                    row(SERVICE_CRON_LEGACY_DOMAIN, {
                        deal_check_enabled: 'false',
                    }),
                    row(OTHER, { deal_check_enabled: 'true' }),
                ],
                'dealCheckEnabled',
            ),
        ).toEqual([SERVICE_CRON_LEGACY_DOMAIN]);
    });

    it('переключатели независимы: один ключ не включает другие', () => {
        const rows = [row(OTHER, { signals_enabled: true })];
        expect(resolveServiceCronPortals(rows, 'signalsEnabled')).toEqual([
            OTHER,
        ]);
        expect(resolveServiceCronPortals(rows, 'dealCheckEnabled')).toEqual([
            SERVICE_CRON_LEGACY_DOMAIN,
        ]);
    });

    it('сервис читает строки приложения «Отдел сервиса»', async () => {
        const listByAppCode = jest
            .fn()
            .mockResolvedValue([row(OTHER, { signals_enabled: true })]);
        const service = new ServiceCronPortalsService({
            listByAppCode,
        } as unknown as PortalAppSettingsService);

        await expect(service.list('signalsEnabled')).resolves.toEqual([OTHER]);
        expect(listByAppCode).toHaveBeenCalledWith(
            EnumPortalAppCode.eventService,
        );
    });
});
