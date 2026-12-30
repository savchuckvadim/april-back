import { Logger, NotFoundException } from '@nestjs/common';
import type { BackendPortalBuilderService } from '@lib/portal-lib/builder';
import type { PortalOuterService } from '@lib/portal-lib/store/outer/portal-outer.service';
import type { PortalRepository } from '@lib/portal-lib/store/portal.repository';
import { PORTAL_SOURCE_DIFFERENCES_LIMIT } from '../portal-source-check.constants';
import { PortalSourceCheckService } from '../portal-source-check.service';
import { portalMap } from './portal-map.fixture';

const DOMAIN = 'april-dev.bitrix24.ru';

describe('PortalSourceCheckService', () => {
    const portals = { findById: jest.fn(), findMany: jest.fn() };
    const laravel = { getByDomain: jest.fn() };
    const builder = { buildByDomain: jest.fn() };
    const service = new PortalSourceCheckService(
        portals as unknown as PortalRepository,
        laravel as unknown as PortalOuterService,
        builder as unknown as BackendPortalBuilderService,
    );

    beforeEach(() => {
        jest.resetAllMocks();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        portals.findById.mockResolvedValue({ id: '12', domain: DOMAIN });
        laravel.getByDomain.mockResolvedValue(portalMap());
        builder.buildByDomain.mockResolvedValue(portalMap());
    });

    it('карты совпали, вебхук задан — готов к переводу', async () => {
        await expect(service.checkOne(12)).resolves.toMatchObject({
            portalId: 12,
            domain: DOMAIN,
            verdict: 'ready',
            webhook: 'same',
            structureWebhook: 'same',
            differencesTotal: 0,
        });
    });

    it('расхождения посчитаны все, отдана первая часть', async () => {
        const fields = Array.from({ length: 150 }, (_, index) => ({
            code: `field_${index}`,
            bitrixId: String(index),
            type: 'string',
        }));
        laravel.getByDomain.mockResolvedValue(
            portalMap({ contact: { bitrixfields: fields } }),
        );

        const result = await service.checkOne(12);

        expect(result.verdict).toBe('differs');
        expect(result.differencesTotal).toBe(300);
        expect(result.differences).toHaveLength(
            PORTAL_SOURCE_DIFFERENCES_LIMIT,
        );
    });

    it('нет вебхука в nestKey — переводить нельзя, даже если карты равны', async () => {
        builder.buildByDomain.mockResolvedValue(
            portalMap({ key: '', C_REST_WEB_HOOK_URL: '' }),
        );

        await expect(service.checkOne(12)).resolves.toMatchObject({
            verdict: 'no_webhook',
            webhook: 'missing_own',
        });
    });

    it('вебхук структуры компании другой — видно, сам вебхук не отдаётся', async () => {
        laravel.getByDomain.mockResolvedValue(
            portalMap({ C_REST_WEB_HOOK_URL: 'rest/9/secret' }),
        );

        const result = await service.checkOne(12);

        expect(result.structureWebhook).toBe('different');
        expect(JSON.stringify(result)).not.toContain('rest/');
    });

    it.each([
        ['laravel_failed', laravel.getByDomain],
        ['own_failed', builder.buildByDomain],
    ])('%s: одна из карт не получена — сверки нет', async (verdict, source) => {
        source.mockRejectedValue(new Error('сбой'));

        await expect(service.checkOne(12)).resolves.toMatchObject({
            verdict,
            webhook: null,
            compared: 0,
        });
    });

    it('Laravel выключен — видно, что портал живёт на своей карте', async () => {
        laravel.getByDomain.mockRejectedValue(new Error('ECONNREFUSED'));

        await expect(service.checkOne(12)).resolves.toMatchObject({
            verdict: 'laravel_failed',
            ownReady: true,
        });
    });

    it('Laravel выключен, вебхука в nestKey нет — портал не готов', async () => {
        laravel.getByDomain.mockRejectedValue(new Error('ECONNREFUSED'));
        builder.buildByDomain.mockResolvedValue(portalMap({ key: '' }));

        await expect(service.checkOne(12)).resolves.toMatchObject({
            ownReady: false,
        });
    });

    it('своя сборка не получилась — портал не готов', async () => {
        builder.buildByDomain.mockRejectedValue(new Error('сбой'));

        await expect(service.checkOne(12)).resolves.toMatchObject({
            ownReady: false,
        });
    });

    it('портала нет — 404', async () => {
        portals.findById.mockResolvedValue(null);

        await expect(service.checkOne(99)).rejects.toBeInstanceOf(
            NotFoundException,
        );
    });

    it('все порталы: без домена пропущены, сбой одного не мешает остальным', async () => {
        portals.findMany.mockResolvedValue([
            { id: '1', domain: 'a.bitrix24.ru' },
            { id: '2', domain: null },
            { id: '3', domain: 'c.bitrix24.ru' },
        ]);
        laravel.getByDomain
            .mockRejectedValueOnce(new Error('сбой'))
            .mockResolvedValueOnce(portalMap());

        const results = await service.checkAll();

        expect(results.map(item => [item.portalId, item.verdict])).toEqual([
            [1, 'laravel_failed'],
            [3, 'ready'],
        ]);
    });
});
