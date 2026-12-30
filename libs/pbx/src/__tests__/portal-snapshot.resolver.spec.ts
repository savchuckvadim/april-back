import { Logger } from '@nestjs/common';
import type { PortalService } from '@lib/portal-lib/portal/portal.service';
import type { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalSource } from '@lib/portal-lib/store/app-settings';
import { PortalSnapshotResolver } from '../lib/portal-snapshot.resolver';
import type { PortalSourceResolver } from '../lib/portal-source.resolver';

const DOMAIN = 'april-dev.bitrix24.ru';

const LARAVEL = {
    domain: DOMAIN,
    key: 'rest/1/laravel',
    deals: [],
    measures: [],
} as unknown as IPortal;

const ownPortal = (key = 'rest/1/nest'): IPortal =>
    ({
        domain: DOMAIN,
        key,
        deals: [{ code: 'sales_base' }],
        measures: [],
    }) as unknown as IPortal;

describe('PortalSnapshotResolver', () => {
    let portals: jest.Mocked<
        Pick<PortalService, 'getPortalByDomain' | 'refreshByDomain'>
    >;
    let source: PortalSource;
    let warn: jest.SpyInstance;

    const build = () =>
        new PortalSnapshotResolver(
            portals as unknown as PortalService,
            {
                isOwn: () => Promise.resolve(source === 'own'),
            } as unknown as PortalSourceResolver,
            new Logger('test'),
        );

    beforeEach(() => {
        source = 'laravel';
        portals = {
            getPortalByDomain: jest.fn().mockResolvedValue(LARAVEL),
            refreshByDomain: jest.fn().mockResolvedValue(LARAVEL),
        };
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });

    afterEach(() => jest.restoreAllMocks());

    describe('источник Laravel', () => {
        it('слепок Laravel, пробелы — из своей сборки', async () => {
            const portal = await build().resolve(DOMAIN, ownPortal());

            expect(portals.getPortalByDomain).toHaveBeenCalledWith(DOMAIN);
            expect(portal.deals).toEqual([{ code: 'sales_base' }]);
        });

        it('Laravel не ответил — работаем на своей сборке, запрос не падает', async () => {
            portals.getPortalByDomain.mockRejectedValue(new Error('timeout'));
            const own = ownPortal();

            await expect(build().resolve(DOMAIN, own)).resolves.toBe(own);
            expect(warn).toHaveBeenCalledWith(
                expect.stringContaining('timeout'),
            );
        });

        it('простой Laravel запоминается: следующий вызов его не ждёт', async () => {
            portals.getPortalByDomain.mockRejectedValue(new Error('timeout'));
            const resolver = build();

            await resolver.resolve(DOMAIN, ownPortal());
            await resolver.resolve(DOMAIN, ownPortal());

            expect(portals.getPortalByDomain).toHaveBeenCalledTimes(1);
        });

        it.each([
            ['своей сборки нет', undefined],
            ['в своей сборке нет вебхука', ownPortal('')],
        ])('Laravel не ответил, %s — ошибка, как раньше', async (_, own) => {
            portals.getPortalByDomain.mockRejectedValue(new Error('timeout'));

            await expect(build().resolve(DOMAIN, own)).rejects.toThrow(
                'timeout',
            );
        });

        it('после ошибки без замены Laravel спрашиваем снова', async () => {
            portals.getPortalByDomain
                .mockRejectedValueOnce(new Error('timeout'))
                .mockResolvedValueOnce(LARAVEL);
            const resolver = build();

            await expect(resolver.resolve(DOMAIN, undefined)).rejects.toThrow();
            await expect(resolver.resolve(DOMAIN, undefined)).resolves.toEqual(
                LARAVEL,
            );
        });
    });

    describe('источник — своя сборка', () => {
        beforeEach(() => {
            source = 'own';
        });

        it('Laravel не вызывается', async () => {
            const own = ownPortal();

            await expect(build().resolve(DOMAIN, own)).resolves.toBe(own);
            expect(portals.getPortalByDomain).not.toHaveBeenCalled();
        });

        it.each([
            ['сборки нет', undefined, 'собрать её не удалось'],
            ['вебхука нет', ownPortal('ключ'), 'в nestKey нет вебхука'],
        ])('%s — слепок Laravel и одно напоминание', async (_, own, reason) => {
            const resolver = build();

            await resolver.resolve(DOMAIN, own);
            const portal = await resolver.resolve(DOMAIN, own);

            expect(portal.key).toBe('rest/1/laravel');
            expect(warn).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledWith(expect.stringContaining(reason));
        });
    });

    describe('refresh', () => {
        it('перечитывает слепок Laravel', async () => {
            await build().refresh(DOMAIN);

            expect(portals.refreshByDomain).toHaveBeenCalledWith(DOMAIN);
        });

        it('на своей сборке Laravel не трогает', async () => {
            source = 'own';

            await build().refresh(DOMAIN);

            expect(portals.refreshByDomain).not.toHaveBeenCalled();
        });

        it('сбой Laravel не роняет вызов', async () => {
            portals.refreshByDomain.mockRejectedValue(new Error('timeout'));

            await expect(build().refresh(DOMAIN)).resolves.toBeUndefined();
        });
    });
});
