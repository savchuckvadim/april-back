import { LeadToWorkKpiService } from '../services/lead-to-work-kpi.service';
import { KpiListFlowService } from '../../../shared/kpi-list-flow/services/kpi-list-flow.service';
import type { KpiEventPayload } from '../../../shared/kpi-list-flow/type/kpi-event-payload.type';
import { LEAD_WORK_KIND } from '../../../shared/event-title';

jest.mock('../../../shared/kpi-list-flow/services/kpi-list-flow.service');

/**
 * «Взять в работу» по лиду: плановая запись KPI несёт автоматический признак
 * «Взят в работу» и тип клиента (задача «Отчёт alfacentr», 10.12.2026);
 * запись «не состоялся» прежнему ответственному — без признака.
 */
describe('LeadToWorkKpiService — признаки', () => {
    const flow = jest.fn();
    beforeEach(() => {
        flow.mockReset();
        (KpiListFlowService as unknown as jest.Mock).mockImplementation(() => ({
            flow,
        }));
    });

    const service = () =>
        new LeadToWorkKpiService(
            {} as never,
            { getTimezone: () => 'Europe/Moscow' } as never,
        );
    const refs = {
        leadId: 5,
        companyRef: null,
        baseDealRef: '$result[set_base_deal]',
        xoDealRef: null,
        companyId: null,
    };
    const payloadOf = (): KpiEventPayload => {
        const calls = flow.mock.calls as KpiEventPayload[][];
        return calls[0][0];
    };

    it('плановая запись — «Взят в работу» и тип клиента', () => {
        service().queuePlanned(
            {
                refs,
                name: 'ООО Ромашка',
                kind: LEAD_WORK_KIND.request,
                responsibleId: 7,
                authorId: null,
                deadline: null,
                takenToWork: true,
                clientType: 'state',
            },
            {} as never,
        );

        expect(payloadOf().values.tags).toEqual(['taken_to_work']);
        expect(payloadOf().values.client_type).toBe('state');
    });

    it('тип клиента не задан — поля нет', () => {
        service().queuePlanned(
            {
                refs,
                name: 'ООО Ромашка',
                kind: LEAD_WORK_KIND.cold,
                responsibleId: 7,
                authorId: null,
                deadline: null,
                takenToWork: true,
                clientType: null,
            },
            {} as never,
        );

        expect(payloadOf().values.client_type).toBeUndefined();
    });

    it('повторная заявка или наша сделка уже есть — без «Взят в работу»', () => {
        service().queuePlanned(
            {
                refs,
                name: 'ООО Ромашка',
                kind: LEAD_WORK_KIND.request,
                responsibleId: 7,
                authorId: null,
                deadline: null,
                takenToWork: false,
                clientType: 'commerc',
            },
            {} as never,
        );

        expect(payloadOf().values.tags).toBeUndefined();
        expect(payloadOf().values.client_type).toBe('commerc');
    });

    it('«не состоялся» прежнему ответственному — без признака', () => {
        service().queueNotHeld(
            {
                refs,
                name: 'ООО Ромашка',
                kind: LEAD_WORK_KIND.cold,
                prevResponsibleId: 3,
                authorId: null,
            },
            {} as never,
        );

        expect(payloadOf().values.tags).toBeUndefined();
    });
});
