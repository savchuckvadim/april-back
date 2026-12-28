import { readdirSync } from 'node:fs';
import { join } from 'node:path';
import {
    type INestApplication,
    RequestMethod,
    type Type,
} from '@nestjs/common';
import {
    GUARDS_METADATA,
    METHOD_METADATA,
    PATH_METADATA,
} from '@nestjs/common/constants';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
    AUTH_OPTIONS,
    type AuthJwtPayload,
    AuthTokenService,
    JwtAuthGuard,
    PORTAL_SESSION_VENDOR_KEY,
    PortalSessionGuard,
    type PortalSessionGuardMode,
    Role,
    RolesGuard,
} from '@lib/auth';
import { ContractTemplateController } from '../modules/contract-template/controllers/contract-template.controller';
import { ContractTemplateDownloadService } from '../modules/contract-template/services/contract-template-download.service';
import { ContractTemplateQueryService } from '../modules/contract-template/services/contract-template-query.service';
import { ContractTemplateService } from '../modules/contract-template/services/contract-template.service';
import { WordTemplateController } from '../modules/offer-template/word/controllers/word-template.controller';
import { DownloadTemplateService } from '../modules/offer-template/word/services/download-template.service';
import { WordTemplatePreviewService } from '../modules/offer-template/word/services/word-template-preview.service';
import { WordTemplateService } from '../modules/offer-template/word/services/word-template.service';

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

interface Route {
    name: string;
    writes: boolean;
    guards: unknown[];
    vendorOpen: boolean;
}

/** GET, меняющие данные: их зовёт старая версия конструктора. */
const WRITING_GETS = new Set([
    'WordTemplateController.archive',
    'WordTemplateController.unarchive',
]);

const metadata = <T>(key: string, target: object): T | undefined =>
    Reflect.getMetadata(key, target) as T | undefined;

const routesOf = (controller: Type): Route[] => {
    const prototype = controller.prototype as Record<string, unknown>;
    const classGuards = metadata<unknown[]>(GUARDS_METADATA, controller) ?? [];
    return Object.getOwnPropertyNames(prototype).flatMap(key => {
        const handler = prototype[key];
        if (typeof handler !== 'function') return [];
        const method = metadata<RequestMethod>(METHOD_METADATA, handler);
        if (method === undefined) return [];
        const name = `${controller.name}.${key}`;
        return [
            {
                name,
                writes: method !== RequestMethod.GET || WRITING_GETS.has(name),
                guards: [
                    ...classGuards,
                    ...(metadata<unknown[]>(GUARDS_METADATA, handler) ?? []),
                ],
                vendorOpen:
                    metadata<boolean>(PORTAL_SESSION_VENDOR_KEY, handler) ===
                    true,
            },
        ];
    });
};

const routes = TEMPLATE_MODULES.flatMap(name =>
    controllerFiles(join(__dirname, '..', 'modules', name)),
)
    .flatMap(controllersOf)
    .flatMap(routesOf);

const TOKENS: Record<string, AuthJwtPayload> = {
    admin: { sub: 'admin', login: 'admin', role: Role.SUPER_USER },
    employee: {
        sub: 'portal:test:1',
        login: '1@test',
        role: Role.CLIENT,
        domain: 'test.bitrix24.ru',
        bitrixUserId: '1',
    },
};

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
            .filter(route => route.writes)
            .filter(route => {
                const adminOnly =
                    route.guards.includes(JwtAuthGuard) &&
                    route.guards.includes(RolesGuard);
                const editors =
                    route.guards.includes(PortalSessionGuard) &&
                    route.vendorOpen;
                return !adminOnly && !editors;
            })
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

    const makeApp = async (
        guardMode: PortalSessionGuardMode,
    ): Promise<INestApplication> => {
        const moduleRef = await Test.createTestingModule({
            controllers: [ContractTemplateController, WordTemplateController],
            providers: [
                { provide: ContractTemplateService, useValue: contracts },
                { provide: ContractTemplateQueryService, useValue: {} },
                { provide: ContractTemplateDownloadService, useValue: {} },
                { provide: WordTemplateService, useValue: words },
                { provide: DownloadTemplateService, useValue: {} },
                { provide: WordTemplatePreviewService, useValue: {} },
                {
                    provide: AuthTokenService,
                    useValue: {
                        verify: (token: string) => {
                            const user = TOKENS[token];
                            if (!user) throw new Error('invalid');
                            return user;
                        },
                    },
                },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: true,
                        publicPaths: [],
                        portalSession: { guardMode },
                    },
                },
            ],
        }).compile();
        const app = moduleRef.createNestApplication({ logger: false });
        await app.init();
        return app;
    };

    /** Код ответа на запрос без токена, от сотрудника и от админки. */
    const statuses = async (
        app: INestApplication,
        method: 'get' | 'delete',
        path: string,
    ): Promise<number[]> => {
        const codes: number[] = [];
        for (const token of [null, 'employee', 'admin']) {
            const call = request(app.getHttpServer() as App)[method](path);
            if (token) void call.set('Authorization', `Bearer ${token}`);
            codes.push((await call).status);
        }
        return codes;
    };

    it.each<[PortalSessionGuardMode, number]>([
        ['report', 200],
        ['enforce', 401],
    ])(
        'режим %s: Word без токена — %i, сотрудник и админка проходят',
        async (mode, anonymous) => {
            const app = await makeApp(mode);

            expect(await statuses(app, 'delete', '/word-templates/1')).toEqual([
                anonymous,
                200,
                200,
            ]);
            expect(
                await statuses(app, 'get', '/word-templates/1/archive'),
            ).toEqual([anonymous, 200, 200]);
            expect(
                await statuses(app, 'get', '/word-templates/public'),
            ).toEqual([200, 200, 200]);

            await app.close();
        },
    );

    it('договоры: в любом режиме только вход админки, чтение тоже', async () => {
        const app = await makeApp('report');

        const [anonymous, employee, admin] = await statuses(
            app,
            'delete',
            '/contract-templates/1',
        );
        expect([anonymous, employee]).toEqual([401, 403]);
        expect(admin).toBeLessThan(300);
        expect(contracts.delete).toHaveBeenCalledTimes(1);
        expect(
            (await statuses(app, 'get', '/contract-templates')).slice(0, 2),
        ).toEqual([401, 403]);

        await app.close();
    });
});
