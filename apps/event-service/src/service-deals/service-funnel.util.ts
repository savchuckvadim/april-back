import { IPCategory } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    PbxDealCategoryCodeEnum,
    PortalDealServiceStageCodeEnum as Stage,
} from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';

/** Воронка сделок «Сервис»; без неё расписаниям отдела сервиса нечего делать. */
export const requireServiceFunnel = (portal: PortalModel): IPCategory => {
    const funnel = portal.getDealCategoryByCode(
        PbxDealCategoryCodeEnum.service_base,
    );
    if (!funnel) throw new Error('на портале нет воронки сделок «Сервис»');
    return funnel;
};

/**
 * Код стадии → её полный номер на портале, например `C18:WARM`. В базе
 * стадия обычно без номера воронки, но бывает и сразу с ним.
 */
export const requireServiceStageIds = (
    portal: PortalModel,
    codes: readonly Stage[],
): ReadonlyMap<Stage, string> => {
    const { bitrixId, stages } = requireServiceFunnel(portal);
    const byCode = new Map(stages.map(stage => [stage.code, stage.bitrixId]));
    const ids = new Map<Stage, string>();
    for (const code of codes) {
        const id = byCode.get(code);
        if (id) ids.set(code, id.includes(':') ? id : `C${bitrixId}:${id}`);
    }
    const missing = codes.filter(code => !ids.has(code));
    if (missing.length) {
        throw new Error(`в воронке «Сервис» нет стадий: ${missing.join(', ')}`);
    }
    return ids;
};
