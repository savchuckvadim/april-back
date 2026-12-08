import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BitrixDateTime, ETimeZone } from '@lib/shared/lib/date';
import {
    IXoEventContext,
    XoEventEntityModel,
} from '../services/models/xo-event-entity.model';

/**
 * «Взять в работу»: в старом формате «ОП Текущей истории работы» (gsirk,
 * `with_op_history_legacy`) холодный обзвон поле не трогает, «ОП История»
 * при этом ведётся как обычно.
 */
const FIELDS: Record<string, { bitrixId: string }> = {
    op_history: { bitrixId: 'OP_HISTORY' },
    op_mhistory: { bitrixId: 'OP_MHISTORY' },
};

const portal = {
    getEntityFieldByCode: (_entity: string, code: string) => FIELDS[code],
    getFieldBitrixId: (field: { bitrixId: string }) =>
        `UF_CRM_${field.bitrixId}`,
    getFieldItemByCode: () => undefined,
} as unknown as PortalModel;

const ctx = (writeOpHistory?: boolean): IXoEventContext => ({
    eventName: 'Заявка',
    deadline: BitrixDateTime.fromPortalInput(
        '09.12.2026 12:00:00',
        ETimeZone.EUROPE_MOSCOW,
    ),
    responsibleId: 5,
    xoCreatedById: 5,
    timezone: ETimeZone.EUROPE_MOSCOW,
    writeOpHistory,
});

const fieldsOf = (writeOpHistory?: boolean) =>
    new XoEventEntityModel(
        portal,
        'company',
        { UF_CRM_OP_HISTORY: 'старая' },
        ctx(writeOpHistory),
    ).getFields();

describe('XoEventEntityModel: op_history и старый формат', () => {
    it('по умолчанию дописывает запись ХО', () => {
        expect(String(fieldsOf()['UF_CRM_OP_HISTORY'])).toContain('старая');
    });

    it('writeOpHistory=false: поле не пишется, «ОП История» — пишется', () => {
        const fields = fieldsOf(false);
        expect(fields).not.toHaveProperty('UF_CRM_OP_HISTORY');
        expect(fields['UF_CRM_OP_MHISTORY']).toBeDefined();
    });
});
