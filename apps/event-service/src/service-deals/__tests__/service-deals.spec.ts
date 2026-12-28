import { BitrixService } from '@/modules/bitrix';
import { PortalDealServiceStageCodeEnum as Stage } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    requireContractPeriodFields,
    requireServiceStageIds,
    ServiceDealsReader,
} from '..';
import {
    CONTRACT,
    FUNNEL_ID,
    servicePortal,
    stageId,
} from './helpers/service-funnel.fixture';

const NO_FUNNEL = servicePortal({
    deals: [{ bitrixfields: [], categories: [] }],
});

describe('воронка «Сервис» портала', () => {
    it('стадии — полными номерами, с номером воронки', () => {
        const ids = requireServiceStageIds(servicePortal(), [
            Stage.in_work,
            Stage.fail,
        ]);
        expect([...ids]).toEqual([
            [Stage.in_work, 'C18:WARM'],
            [Stage.fail, 'C18:LOSE'],
        ]);
    });

    it('номер воронки уже есть в базе — второй раз не добавляется', () => {
        const portal = servicePortal();
        const [stage] = portal.getPortal().deals[0].categories[0].stages;
        stage.bitrixId = 'C18:NEW';
        expect([...requireServiceStageIds(portal, [Stage.new])]).toEqual([
            [Stage.new, 'C18:NEW'],
        ]);
    });

    it('чего-то нет — ошибка говорит, чего именно', () => {
        const portal = servicePortal();
        const [funnel] = portal.getPortal().deals[0].categories;
        funnel.stages = funnel.stages.filter(
            ({ code }) => code !== (Stage.reg_six as string),
        );
        expect(() =>
            requireServiceStageIds(portal, [Stage.new, Stage.reg_six]),
        ).toThrow(/нет стадий: service_reg_six/);
        expect(() => requireServiceStageIds(NO_FUNNEL, [Stage.new])).toThrow(
            /нет воронки сделок «Сервис»/,
        );
        expect(() => requireContractPeriodFields(NO_FUNNEL)).toThrow(
            /нет полей с датами договора/,
        );
    });
});

describe('чтение сервисных сделок', () => {
    const read = async (
        run: (reader: ServiceDealsReader) => Promise<unknown>,
    ): Promise<unknown[]> => {
        const all = jest.fn().mockResolvedValue([]);
        const bitrix = { deal: { all } } as unknown as BitrixService;
        await run(new ServiceDealsReader(bitrix, servicePortal()));
        return all.mock.calls[0] as unknown[];
    };

    it('открытые: вся воронка, вместе с датами договора', async () => {
        const [filter, select] = await read(reader => reader.open());
        expect(filter).toEqual({ CATEGORY_ID: FUNNEL_ID, CLOSED: 'N' });
        expect(select).toEqual(
            expect.arrayContaining([CONTRACT.start, CONTRACT.end, 'STAGE_ID']),
        );
    });

    it('на стадиях; с номером сделки — только она', async () => {
        const [filter] = await read(reader =>
            reader.onStages([stageId(Stage.fail)], 77),
        );
        expect(filter).toEqual({
            CATEGORY_ID: FUNNEL_ID,
            '@STAGE_ID': ['C18:LOSE'],
            ID: 77,
        });
    });
});
