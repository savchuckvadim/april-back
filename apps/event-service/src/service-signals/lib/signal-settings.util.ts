import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { parseUserIds } from '@lib/portal-lib/store/app-settings';
import {
    SIGNAL_LOOKBACK_HOURS,
    SIGNAL_SETTLE_MS,
} from '../consts/service-signals.const';
import { SignalWindow } from '../types/service-signal.type';

/**
 * Группы задач сигналов: выбранные в админке, а без них — известная коду.
 * Пусто — портал новый, и группы на нём ещё не выбрали.
 */
export const resolveSignalGroupIds = (
    setting: string,
    portal: PortalModel,
): number[] => {
    const ids = parseUserIds(setting);
    if (ids.length) return ids;
    const known = portal.getServiceSignalTaskGroupId();
    return known ? [known] : [];
};

/** Окно поиска: последние N часов без самых свежих задач. */
export const signalWindow = (
    lookbackHours: number,
    now: Date,
): SignalWindow => {
    const { min, max } = SIGNAL_LOOKBACK_HOURS;
    const hours = Math.min(Math.max(lookbackHours, min), max);
    return {
        from: new Date(now.getTime() - hours * 60 * 60_000),
        to: new Date(now.getTime() - SIGNAL_SETTLE_MS),
    };
};
