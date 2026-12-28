import type { PortalSessionGuardMode } from '@lib/auth';
import { CounterAdminController } from '@lib/portal-lib/konstructor/document-counter/controllers/counter-admin.controller';
import { CounterNumberController } from '@lib/portal-lib/konstructor/document-counter/controllers/counter-number.controller';
import { CounterAdminService } from '@lib/portal-lib/konstructor/document-counter/services/counter-admin.service';
import { CounterNumberService } from '@lib/portal-lib/konstructor/document-counter/services/counter-number.service';
import { ProviderController } from '@lib/portal-lib/konstructor/provider/provider.controller';
import { ProviderService } from '@lib/portal-lib/konstructor/provider/provider.service';
import {
    makeGuardedApp,
    routesOf,
    statusesOf,
} from './fixtures/write-access.fixture';

/**
 * Доступ к поставщикам и счётчикам номеров (правила —
 * modules/template-access/README.md): реквизиты и номера правит только
 * админка, конструктор читает и берёт следующий номер.
 */

const CONTROLLERS = [
    ProviderController,
    CounterAdminController,
    CounterNumberController,
];

describe('поставщики и счётчики: чем закрыта каждая ручка', () => {
    it('новая ручка появляется здесь вместе со своим доступом', () => {
        const access = Object.fromEntries(
            CONTROLLERS.flatMap(routesOf).map(route => [
                route.name,
                route.access,
            ]),
        );

        expect(access).toEqual({
            'ProviderController.getProvider': 'open',
            'ProviderController.getProviderByDomain': 'open',
            'ProviderController.createProvider': 'admin',
            'ProviderController.updateRq': 'admin',
            'ProviderController.deleteProvider': 'admin',
            'CounterAdminController.getInitial': 'admin',
            'CounterAdminController.getAllCounters': 'admin',
            'CounterAdminController.findAllByRq': 'admin',
            'CounterAdminController.findOne': 'admin',
            'CounterAdminController.create': 'admin',
            'CounterAdminController.remove': 'admin',
            'CounterNumberController.getNextNumber': 'editors',
            'CounterNumberController.peekCurrentNumber': 'open',
            'CounterNumberController.previewNextNumber': 'open',
            'CounterNumberController.setCurrentNumber': 'admin',
        });
    });
});

describe('поставщики и счётчики по HTTP', () => {
    const providers = {
        findByDomain: jest.fn().mockResolvedValue([]),
        createWithRq: jest.fn().mockResolvedValue({}),
        updateRq: jest.fn().mockResolvedValue({}),
        delete: jest.fn().mockResolvedValue(undefined),
    };
    const counters = {
        getAllCounters: jest.fn().mockResolvedValue([]),
        remove: jest.fn().mockResolvedValue({}),
    };
    const numbers = {
        getNextNumber: jest.fn().mockResolvedValue('7'),
        peekCurrentNumber: jest.fn().mockResolvedValue('6'),
        setCurrent: jest.fn().mockResolvedValue('100'),
    };

    const makeApp = (guardMode: PortalSessionGuardMode) =>
        makeGuardedApp(guardMode, CONTROLLERS, [
            { provide: ProviderService, useValue: providers },
            { provide: CounterAdminService, useValue: counters },
            { provide: CounterNumberService, useValue: numbers },
        ]);

    beforeEach(() => jest.clearAllMocks());

    it('запись: без токена 401, сотруднику портала 403, админка проходит', async () => {
        const app = await makeApp('report');

        expect(await statusesOf(app, 'post', '/provider')).toEqual([
            401, 403, 201,
        ]);
        expect(await statusesOf(app, 'patch', '/provider/rq/1')).toEqual([
            401, 403, 200,
        ]);
        expect(await statusesOf(app, 'delete', '/provider/1')).toEqual([
            401, 403, 204,
        ]);
        expect(
            await statusesOf(app, 'get', '/document-counter/admin/all'),
        ).toEqual([401, 403, 200]);
        expect(
            await statusesOf(app, 'delete', '/document-counter/admin/1'),
        ).toEqual([401, 403, 200]);
        expect(
            await statusesOf(app, 'put', '/document-counter/current/1/invoice'),
        ).toEqual([401, 403, 200]);

        expect(providers.createWithRq).toHaveBeenCalledTimes(1);
        expect(providers.updateRq).toHaveBeenCalledTimes(1);
        expect(providers.delete).toHaveBeenCalledTimes(1);
        expect(counters.remove).toHaveBeenCalledTimes(1);
        expect(numbers.setCurrent).toHaveBeenCalledTimes(1);

        await app.close();
    });

    it.each<[PortalSessionGuardMode, number]>([
        ['report', 200],
        ['enforce', 401],
    ])(
        'режим %s: следующий номер без токена — %i, чтение открыто',
        async (mode, anonymous) => {
            const app = await makeApp(mode);

            expect(
                await statusesOf(
                    app,
                    'get',
                    '/document-counter/next/1/invoice',
                ),
            ).toEqual([anonymous, 200, 200]);
            expect(
                await statusesOf(
                    app,
                    'get',
                    '/document-counter/peek/1/invoice',
                ),
            ).toEqual([200, 200, 200]);
            expect(
                await statusesOf(
                    app,
                    'get',
                    '/provider/domain/test.bitrix24.ru',
                ),
            ).toEqual([200, 200, 200]);

            await app.close();
        },
    );
});
