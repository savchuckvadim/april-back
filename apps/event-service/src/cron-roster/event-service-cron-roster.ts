import { CronJobInfo, CronJobPortal, CronJobsRoster } from '@lib/core/schedule';
import {
    EnumPortalAppCode,
    PORTAL_APP_SETTINGS_SCHEMA,
    PortalAppSettingsRecord,
} from '@lib/portal-lib/store/app-settings';
import {
    resolveServiceCronPortals,
    ServiceCronSwitch,
} from '../cron-portals/service-cron-portals';
import { CronJobName } from '../deals-schedule/deals-schedule.const';
import { SERVICE_SIGNALS_CRON_NAME } from '../service-signals/consts/service-signals.const';

const { signalsDryRun } =
    PORTAL_APP_SETTINGS_SCHEMA[EnumPortalAppCode.eventService];

type PortalRows = readonly PortalAppSettingsRecord[];

interface ServiceCron {
    readonly name: string;
    readonly purpose: string;
    readonly enabledBy: ServiceCronSwitch;
    /** Пометка режима на портале. */
    readonly note?: (rows: PortalRows, domain: string) => string | undefined;
}

/** Сигналы пишутся в Битрикс, только если пробный режим явно выключен. */
const trialNote: ServiceCron['note'] = (rows, domain) => {
    const row = rows.find(item => item.domain === domain);
    return row?.settings[signalsDryRun.code] === false
        ? undefined
        : 'пробный режим, без записи';
};

/** Что делает каждое расписание отдела сервиса. */
const SERVICE_CRONS: readonly ServiceCron[] = [
    {
        name: SERVICE_SIGNALS_CRON_NAME,
        purpose: 'новые сервисные сигналы в «ОРК История», каждые 10 минут',
        enabledBy: 'signalsEnabled',
        note: trialNote,
    },
    {
        name: CronJobName.MOVE_DEALS,
        purpose: 'перенос сделок сервиса по стадиям, каждые 5 часов',
        enabledBy: 'dealStagesEnabled',
    },
    {
        name: CronJobName.CHECK_DEALS_EVERY_WEEK,
        purpose: 'проверка сделок и предупреждения менеджерам, пятница 15:00',
        enabledBy: 'dealCheckEnabled',
    },
    {
        name: CronJobName.ACTUALIZE_FIN_SERVICES_WITH_TASKS,
        purpose: 'пересчёт актов и задачи менеджерам, четверг 20:25',
        enabledBy: 'actsRefreshEnabled',
    },
];

/** Сведения для стартового отчёта: порталы — по тем же настройкам, что у кронов. */
export const buildEventServiceCronRoster = (rows: PortalRows): CronJobsRoster =>
    new Map(
        SERVICE_CRONS.map(
            ({ name, purpose, enabledBy, note }): [string, CronJobInfo] => {
                const toPortal = (domain: string): CronJobPortal => {
                    const text = note?.(rows, domain);
                    return text ? { domain, note: text } : { domain };
                };
                const portals = resolveServiceCronPortals(rows, enabledBy);
                return [name, { purpose, portals: portals.map(toPortal) }];
            },
        ),
    );
