import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { TmcOpenRequestLookup } from '../services/tmc-open-request.lookup';

const STAGES = [
    { id: 1, code: 'rpa_pres_new' },
    { id: 5, code: 'rpa_pres_success' },
    { id: 6, code: 'rpa_pres_fail' },
];

const make = (items: unknown[], stages: unknown[] = STAGES) => {
    const list = jest.fn(() => Promise.resolve({ result: { items } }));
    const lookup = new TmcOpenRequestLookup(
        {
            rpaItem: { list },
            rpaStage: {
                listForType: () => Promise.resolve({ result: { stages } }),
            },
        } as unknown as BitrixService,
        {
            getRpaByCode: () => ({ bitrixId: 7 }),
            getRpaFieldBitrixIdByCode: (_rpa: string, code: string) =>
                `UF_${code.toUpperCase()}`,
        } as unknown as PortalModel,
    );
    return { lookup, list };
};

describe('TmcOpenRequestLookup', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    it('находит ждущую заявку по сделке ТМЦ, закрытые пропускает', async () => {
        const { lookup, list } = make([
            { id: 48, stageId: 6 },
            { id: 47, stageId: 5 },
            { id: 46, stageId: 1, UF_RPA_TMC_COMMENT: ['Просьба'] },
        ]);

        await expect(lookup.find(900)).resolves.toEqual({
            id: 46,
            comments: ['Просьба'],
        });
        expect(list).toHaveBeenCalledWith(
            expect.objectContaining({
                typeId: 7,
                filter: { UF_RPA_CRM_TMC_DEAL: 900 },
            }),
        );
    });

    it('все заявки согласованы или отклонены — новая просьба будет новой заявкой', async () => {
        const { lookup } = make([{ id: 47, stageId: 5 }]);
        await expect(lookup.find(900)).resolves.toBeNull();
    });

    it('сделки ещё нет — портал не спрашиваем', async () => {
        const { lookup, list } = make([]);
        await expect(lookup.find(0)).resolves.toBeNull();
        expect(list).not.toHaveBeenCalled();
    });

    it('стадии не прочитались — заявка создаётся новой, отчёт не падает', async () => {
        const { lookup } = make([{ id: 46, stageId: 1 }], []);
        await expect(lookup.find(900)).resolves.toBeNull();
    });
});
