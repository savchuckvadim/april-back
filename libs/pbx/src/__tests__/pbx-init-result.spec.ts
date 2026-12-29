import type { BitrixService } from '@/modules/bitrix/bitrix.service';
import type {
    IPDeal,
    IPortal,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { pbxInitResult } from '../lib/pbx-init-result';

const bitrix = { id: 'bitrix' } as unknown as BitrixService;

const sharedPortal = (): IPortal =>
    ({
        id: 1,
        domain: 'april-dev.bitrix24.ru',
        deals: [{ code: 'deal', bitrixfields: [] }],
        measures: [],
    }) as unknown as IPortal;

describe('результат init: копия карты по требованию', () => {
    let portal: IPortal;
    let internalPortal: IPortal;
    let createModel: jest.Mock<PortalModel, [IPortal]>;

    const build = (internal: IPortal | undefined = internalPortal) =>
        pbxInitResult({
            bitrix,
            portal,
            internalPortal: internal,
            createModel,
        });

    beforeEach(() => {
        portal = sharedPortal();
        internalPortal = sharedPortal();
        createModel = jest.fn(
            own => ({ getPortal: () => own }) as unknown as PortalModel,
        );
    });

    it('кому нужен только клиент Битрикса, карту не читает и модель не создаёт', () => {
        const read = jest.fn();
        portal = new Proxy(portal, {
            ownKeys: target => {
                read();
                return Reflect.ownKeys(target);
            },
        });

        const { bitrix: client } = build();

        expect(client).toBe(bitrix);
        expect(read).not.toHaveBeenCalled();
        expect(createModel).not.toHaveBeenCalled();
    });

    it('карта и модель смотрят на одну и ту же копию', () => {
        const result = build();

        expect(result.portal).toEqual(portal);
        expect(result.portal).not.toBe(portal);
        expect(result.portal).toBe(result.portal);
        expect(result.PortalModel.getPortal()).toBe(result.portal);
        expect(result.PortalModel).toBe(result.PortalModel);
        expect(createModel).toHaveBeenCalledTimes(1);
    });

    it('правка копии не задевает общую карту и чужие копии', () => {
        const first = build();
        first.portal.deals.push({} as IPDeal);

        expect(portal).toEqual(sharedPortal());
        expect(build().portal).toEqual(sharedPortal());
    });

    it('своя сборка тоже отдаётся копией, а её отсутствие видно', () => {
        const result = build();

        expect(result.internalPortal).toEqual(internalPortal);
        expect(result.internalPortal).not.toBe(internalPortal);
        expect(
            pbxInitResult({
                bitrix,
                portal,
                internalPortal: undefined,
                createModel,
            }).internalPortal,
        ).toBeUndefined();
    });
});
