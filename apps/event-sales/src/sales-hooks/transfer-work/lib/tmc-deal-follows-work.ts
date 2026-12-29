import { IBXDeal } from '@/modules/bitrix';

type DealOwner = Pick<IBXDeal, 'ASSIGNED_BY_ID'>;

/**
 * Переезжает ли сделка ТМЦ вместе с передаваемой работой.
 *
 * Да — когда передают работу её же ответственного: у клиента нет основной
 * сделки (он целиком у ТМЦ) либо основная и сделка ТМЦ за одним человеком.
 * Нет — когда основную ведёт менеджер ОП, а заявку подал сотрудник ТМЦ:
 * раньше сделка ТМЦ уезжала к новому менеджеру ОП, и сотрудник ТМЦ терял
 * и клиента из своего списка, и засчитанную презентацию.
 */
export function tmcDealFollowsWork(
    tmcDeal: DealOwner,
    baseDeals: readonly DealOwner[],
): boolean {
    if (!baseDeals.length) return true;
    const owner = String(tmcDeal.ASSIGNED_BY_ID ?? '');
    return baseDeals.some(
        ({ ASSIGNED_BY_ID }) => String(ASSIGNED_BY_ID ?? '') === owner,
    );
}
