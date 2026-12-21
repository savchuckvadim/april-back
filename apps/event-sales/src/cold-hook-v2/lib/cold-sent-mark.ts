import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    toXoBusyMode,
    XO_INTENT_FIELD_CODES,
} from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';
import { bxFieldText } from '@lib/shared/lib/utils';
import { XoIntentModel } from '../../lead-request/intake/xo-intent.model';
import { XoDispatchMarkerModel } from '../../shared/xo-dispatch/xo-dispatch-marker.model';
import { EnumColdCallEntityType } from '../dto/cold.dto';
import { ColdTarget } from '../services/target/cold-target.types';

/** Команда отметки «хук отправлен» на входной сущности хука. */
export interface ColdSentMark {
    cmd: string;
    entityType: 'company' | 'deal';
    entityId: number;
    fields: Record<string, string>;
}

/**
 * Поля отметки «хук отработал» на входной сущности хука (чистая функция):
 *  - `op_xo_revive_sent_at` = `stamp` — по нему подстраховка видит, что хук
 *    доехал (метки на портале может не быть — остальное пишется всё равно);
 *  - «ОП ХО с очищением?» → 0: забирать клиента — разовый выбор отправившего
 *    (решение владельца 19.10.2026), иначе следующий ХО по карточке снова
 *    забрал бы клиента у коллеги;
 *  - «ОП ХО: клиент в работе» = `take` → пусто, на ЛЮБОМ исходе (старт,
 *    уступка, обход, нехватка данных, повтор): иначе через месяцы реанимация
 *    отказников прочитала бы его и забрала клиента. `skip` / `assign`
 *    остаются — их читают подстраховка и реанимация, а стирать их при flush
 *    опасно (гонка с повторным запуском). Ключ — по слепку, без него —
 *    канонное имя из строки карточки (поле поставили руками).
 *
 * null — писать нечего или у входа нет id.
 */
export const buildColdSentMark = (input: {
    PortalModel: PortalModel;
    target: ColdTarget;
    /** Время отметки в локали портала, `DD.MM.YYYY HH:mm:ss`. */
    stamp: string;
}): ColdSentMark | null => {
    const { PortalModel, target, stamp } = input;
    const entityType =
        target.hook.entityType === EnumColdCallEntityType.COMPANY
            ? 'company'
            : 'deal';
    const entityId = Number(target.hook.entityId);
    if (!Number.isFinite(entityId) || entityId <= 0) return null;

    const fields: Record<string, string> = {};
    const sentAt = new XoDispatchMarkerModel(PortalModel, entityType).fieldName(
        'sentAt',
    );
    if (sentAt) fields[sentAt] = stamp;

    const forceField = PortalModel.getEntityFieldByCode(
        entityType,
        XO_INTENT_FIELD_CODES.isForce,
    );
    if (forceField) fields[PortalModel.getFieldBitrixId(forceField)] = '0';

    const row = (
        entityType === 'company' ? target.company : target.entryDeal
    ) as Record<string, unknown> | null;
    const busyKey = row
        ? new XoIntentModel(PortalModel, entityType).busyModeFieldKey(row)
        : null;
    if (busyKey && toXoBusyMode(bxFieldText(row?.[busyKey])) === 'take') {
        fields[busyKey] = '';
    }

    if (!Object.keys(fields).length) return null;
    return { cmd: `xo2_sent_${target.hookKey}`, entityType, entityId, fields };
};
