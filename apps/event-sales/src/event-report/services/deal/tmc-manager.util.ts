import { IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { positiveId } from './deal-notice.util';

/** Поле сделки «Менеджер ТМЦ» — его ставит отчёт из режима ТМЦ. */
export const TMC_MANAGER_FIELD_CODE = 'manager_tmc';

/**
 * Сотрудник ТМЦ, который ведёт сделку: поле «Менеджер ТМЦ», а без него —
 * ответственный.
 *
 * Поле первым, потому что с 06.11 по выпуск исправления согласование
 * заявки переписывало ответственного сделки ТМЦ на менеджера ОП, а поле
 * не трогало. Назван сам менеджер ОП (`excludeUserId`) — сотрудник ТМЦ
 * неизвестен: лучше `null`, чем засчитать чужую работу.
 */
export function tmcManagerIdOf(
    portal: PortalModel,
    deal: Partial<IBXDeal> | null | undefined,
    excludeUserId?: number | null,
): number | null {
    if (!deal) return null;
    const row = deal as Record<string, unknown>;
    const field = portal.getEntityFieldByCode('deal', TMC_MANAGER_FIELD_CODE);
    const fromField = field?.bitrixId
        ? positiveId(row[`UF_CRM_${field.bitrixId}`])
        : null;
    const managerId = fromField ?? positiveId(row.ASSIGNED_BY_ID);
    return managerId && managerId === excludeUserId ? null : managerId;
}
