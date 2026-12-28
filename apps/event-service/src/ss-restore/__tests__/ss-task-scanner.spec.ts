import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import {
    EnumOrkEventAction,
    EnumOrkEventType,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';
import {
    orkHistoryList,
    orkItemId,
    orkProperty,
} from '../../ork-history/__tests__/ork-history.fixture';
import { SsTaskScanner } from '../services/ss-task-scanner.service';

const row = (
    type: EnumOrkEventType,
    action: EnumOrkEventAction,
    fields: Record<string, unknown> = {},
): Record<string, unknown> => ({
    ID: '5',
    NAME: '(7000001) Сигнал',
    [orkProperty('ork_event_type')]: {
        1: String(orkItemId('ork_event_type', type)),
    },
    [orkProperty('ork_event_action')]: {
        2: String(orkItemId('ork_event_action', action)),
    },
    ...fields,
});

describe('строки сигналов компании', () => {
    it('даты «Состоялся» и строки «Создан», остальное не берётся', async () => {
        const { et_ork_signal, et_ork_edu } = EnumOrkEventType;
        const { ea_ork_done, ea_ork_act_create, ea_ork_plan } =
            EnumOrkEventAction;
        const date = { [orkProperty('ork_event_date')]: '12.08.2026 10:00:00' };
        const all = jest.fn().mockResolvedValue([
            row(et_ork_signal, ea_ork_done, date),
            row(et_ork_edu, ea_ork_done, date),
            row(et_ork_signal, ea_ork_plan),
            row(et_ork_signal, ea_ork_act_create, {
                [orkProperty('ork_crm_contact')]: { 3: 'C_72' },
            }),
        ]);
        const scanner = new SsTaskScanner(
            { listItem: { all } } as unknown as BitrixService,
            {} as PortalModel,
            orkHistoryList(),
        );

        expect(await scanner.loadCompanySignalRows(100)).toEqual({
            doneDates: ['12.08.2026 10:00:00'],
            created: [{ id: 5, name: '(7000001) Сигнал', contactId: 72 }],
        });
        expect(all).toHaveBeenCalledWith({
            IBLOCK_ID: '93',
            filter: { [orkProperty('crm')]: ['CO_100'] },
        });
    });
});
