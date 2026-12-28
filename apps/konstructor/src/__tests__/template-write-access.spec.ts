import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import { RequestMethod, type Type } from '@nestjs/common';
import { PATH_METADATA } from '@nestjs/common/constants';
import type { PortalSessionGuardMode } from '@lib/auth';
import { ContractTemplateController } from '../modules/contract-template/controllers/contract-template.controller';
import { ContractTemplateDownloadService } from '../modules/contract-template/services/contract-template-download.service';
import { ContractTemplateQueryService } from '../modules/contract-template/services/contract-template-query.service';
import { ContractTemplateService } from '../modules/contract-template/services/contract-template.service';
import { WordTemplateController } from '../modules/offer-template/word/controllers/word-template.controller';
import { DownloadTemplateService } from '../modules/offer-template/word/services/download-template.service';
import { WordTemplatePreviewService } from '../modules/offer-template/word/services/word-template-preview.service';
import { WordTemplateService } from '../modules/offer-template/word/services/word-template.service';
import {
    makeGuardedApp,
    routesOf,
    statusesOf,
} from './fixtures/write-access.fixture';

/**
 * Доступ к записи шаблонов (правила — modules/template-access/README.md):
 * ни одной пишущей ручки без проверки входа, и сами правила по HTTP.
 */

const TEMPLATE_MODULES = [
    'contract-template',
    'invoice-template',
    'supply-report-template',
    'offer-template',
];

const controllerFiles = (dir: string): string[] =>
    readdirSync(dir, { recursive: true, encoding: 'utf8' })
        .filter(file => file.endsWith('.controller.ts'))
        .map(file => join(dir, file));

const controllersOf = (file: string): Type[] =>
    Object.values(
        // eslint-disable-next-line @typescript-eslint/no-require-imports
        require(file) as Record<string, unknown>,
    ).filter(
        (value): value is Type =>
            typeof value === 'function' &&
            Reflect.hasMetadata(PATH_METADATA, value),
    );

/** GET, меняющие данные: их зовёт старая версия конструктора. */
const WRITING_GETS = new Set([
    'WordTemplateController.archive',
    'WordTemplateController.unarchive',
]);

const routes = TEMPLATE_MODULES.flatMap(name =>
    controllerFiles(join(__dirname, '..', 'modules', name)),
)
    .flatMap(controllersOf)
    .flatMap(routesOf);

describe('запись шаблонов: у каждой ручки есть проверка входа', () => {
    it('найдены ручки всех четырёх справочников', () => {
        const names = routes.map(route => route.name);
        expect(names).toEqual(
            expect.arrayContaining([
                'ContractTemplateController.remove',
                'InvoiceTemplateController.remove',
                'SupplyReportTemplateController.remove',
                'OfferTemplateImageController.remove',
                'WordTemplateController.archive',
                'UserSelectedTemplateController.remove',
            ]),
        );
    });

    it('пишущая ручка закрыта входом админки или сессией портала', () => {
        const open = routes
            .filter(
                route =>
                    route.method !== RequestMethod.GET ||
                    WRITING_GETS.has(route.name),
            )
            .filter(route => route.access === 'open')
            .map(route => route.name);

        expect(open).toEqual([]);
    });
});

describe('запись шаблонов по HTTP', () => {
    const contracts = { delete: jest.fn().mockResolvedValue(undefined) };
    const words = {
        delete: jest.fn().mockResolvedValue(true),
        archive: jest.fn().mockResolvedValue(true),
        findPublic: jest.fn().mockResolvedValue([]),
    };

    const makeApp = (guardMode: PortalSessionGuardMode) =>
        makeGuardedApp(
            guardMode,
            [ContractTemplateController, WordTemplateController],
            [
                { provide: ContractTemplateService, useValue: contracts },
                { provide: ContractTemplateQueryService, useValue: {} },
                { provide: ContractTemplateDownloadService, useValue: {} },
                { provide: WordTemplateService, useValue: words },
                { provide: DownloadTemplateService, useValue: {} },
                { provide: WordTemplatePreviewService, useValue: {} },
            ],
        );

    it.each<[PortalSessionGuardMode, number]>([
        ['report', 200],
        ['enforce', 401],
    ])(
        'режим %s: Word без токена — %i, сотрудник и админка проходят',
        async (mode, anonymous) => {
            const app = await makeApp(mode);

            expect(
                await statusesOf(app, 'delete', '/word-templates/1'),
            ).toEqual([anonymous, 200, 200]);
            expect(
                await statusesOf(app, 'get', '/word-templates/1/archive'),
            ).toEqual([anonymous, 200, 200]);
            expect(
                await statusesOf(app, 'get', '/word-templates/public'),
            ).toEqual([200, 200, 200]);

            await app.close();
        },
    );

    it('договоры: в любом режиме только вход админки, чтение тоже', async () => {
        const app = await makeApp('report');

        const [anonymous, employee, admin] = await statusesOf(
            app,
            'delete',
            '/contract-templates/1',
        );
        expect([anonymous, employee]).toEqual([401, 403]);
        expect(admin).toBeLessThan(300);
        expect(contracts.delete).toHaveBeenCalledTimes(1);
        expect(
            (await statusesOf(app, 'get', '/contract-templates')).slice(0, 2),
        ).toEqual([401, 403]);

        await app.close();
    });
});
