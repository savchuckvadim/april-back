import { parseUserIds } from '@lib/portal-lib/store/app-settings';
import { SERVICE_CRON_LEGACY_DOMAIN } from '../../cron-portals/service-cron-portals';

/** Кто получал сводку на gsr до появления настройки. */
const LEGACY_REPORT_USER_ID = 187;

/**
 * Кому слать сводку по всем ответственным: выбранным в админке. Никого не
 * выбрали — на gsr прежнему получателю, на остальных порталах никому.
 */
export const dealCheckRecipients = (
    domain: string,
    setting: string,
): string[] => {
    const chosen = parseUserIds(setting);
    if (chosen.length) return chosen.map(String);
    return domain.toLowerCase() === SERVICE_CRON_LEGACY_DOMAIN
        ? [String(LEGACY_REPORT_USER_ID)]
        : [];
};
