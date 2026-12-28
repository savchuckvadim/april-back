import { ORK_HISTORY_LIST } from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import { IPBXList } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/** Список «ОРК История» портала; не установлен — понятная ошибка. */
export const requireOrkHistoryList = (portal: PortalModel): IPBXList => {
    const list = portal.getListByCode(ORK_HISTORY_LIST.CODE);
    if (!list?.bitrixId) {
        throw new Error('На портале нет списка «ОРК История»');
    }
    return list;
};
