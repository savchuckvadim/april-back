import { Injectable } from '@nestjs/common';
import { PbxSmartItemFieldsService } from '@lib/portal-lib/pbx/smart-item-fields';
import { IPSmart } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    ActSmartFields,
    findActSmartFields,
} from './utils/act-smart-fields.util';

/** Смарт-процесс актов портала и имена его полей. */
export interface ActSmart {
    smart: IPSmart;
    fields: ActSmartFields;
}

/**
 * Находит смарт-процесс актов на портале. Нет его или его полей — ошибка:
 * без них пересчёт принял бы существующие акты за отсутствующие.
 */
@Injectable()
export class ActSmartResolver {
    constructor(private readonly itemFields: PbxSmartItemFieldsService) {}

    async resolve(domain: string, portal: PortalModel): Promise<ActSmart> {
        const smart = portal.getSmartByType('service_act');
        if (!smart?.entityTypeId) {
            throw new Error('на портале нет смарт-процесса актов');
        }
        const live = await this.itemFields.resolveFields(
            domain,
            smart.entityTypeId,
        );
        if (!live) {
            // Неудачу сервис помнит 10 минут, а следующей сделке она не нужна.
            this.itemFields.invalidate(domain);
            throw new Error('не удалось прочитать поля смарт-процесса актов');
        }
        return { smart, fields: findActSmartFields(live) };
    }
}
