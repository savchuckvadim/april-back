/* eslint-disable @typescript-eslint/no-unsafe-member-access -- тело запроса после валидации проверяется по вложенным путям */
import 'reflect-metadata';
import { type INestApplication } from '@nestjs/common';
import { Test } from '@nestjs/testing';
import request from 'supertest';
import type { App } from 'supertest/types';
import {
    type AuthJwtPayload,
    AuthTokenService,
    PortalSessionGuard,
    Role,
} from '@lib/auth';
import { AUTH_OPTIONS } from '@lib/auth/config/auth.constants';
import {
    PORTAL_SESSION_ENFORCE_KEY,
    PORTAL_SESSION_VIEW_AS_KEY,
} from '@lib/auth/portal-session/portal-session.const';
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { KonstructorInvoiceApiController } from '../controllers/konstructor-invoice-api.controller';
import { KonstructorInvoiceApiUseCase } from '../use-cases/invoice-api.use-case';
import { KonstructorInvoiceGenerateUseCase } from '../use-cases/invoice-generate.use-case';

const DOMAIN = 'april-garant.bitrix24.ru';

const SESSIONS: Record<string, AuthJwtPayload> = {
    'own-portal': {
        sub: `portal:${DOMAIN}:447`,
        login: `447@${DOMAIN}`,
        role: Role.CLIENT,
        domain: DOMAIN,
        bitrixUserId: '447',
        isAdmin: false,
    },
};

const OPERATION_ID = '0b8a5c3e-6f1d-4c7e-9a52-1d2f3a4b5c6d';

const supply = {
    code: 'internet_5',
    type: 'internet',
    number: 5,
    name: 'Интернет 5 ОД',
    coefficient: 1,
};

const contract = {
    id: 1,
    contract: {
        id: 1,
        name: 'Лицензионный',
        shortName: 'Лиц.',
        fullName: 'Лицензионный договор',
        created_at: '2026-01-01',
        updated_at: null,
    },
    code: 'lic',
    shortName: 'Лиц.',
    number: 3,
    aprilName: 'Лицензионный',
    bitrixName: 'Лицензионный',
    discount: 0,
    itemId: 11,
    prepayment: 1,
    order: 1,
    portalMeasure: {
        id: 1,
        measure_id: 1,
        portal_id: 1,
        bitrixId: '9',
        name: 'мес.',
        shortName: 'мес.',
        fullName: 'месяц',
        created_at: '2026-01-01',
        updated_at: '2026-01-01',
        measure: {},
    },
    measureCode: 9,
    measureFullName: 'месяц',
    measureId: 1,
    measureName: 'мес.',
    measureNumber: 1,
};

const row = (sum: number) => ({
    number: 1,
    name: 'Гарант',
    shortName: 'Гарант',
    type: 'garant',
    id: 1,
    setId: 1,
    isUpdating: false,
    complect: { type: 'base', number: 1 },
    contract: { name: 'Лицензионный', number: 3 },
    price: {
        default: sum,
        current: sum,
        measure: {
            id: 1,
            code: 9,
            type: 1,
            name: 'мес.',
            contractNumber: 3,
        },
        month: 12,
        quantity: 1,
        discount: { precent: 1, amount: 0, current: 'percent' },
        sum,
    },
    product: {
        number: 1,
        name: 'Гарант',
        productId: null,
        complectNumber: 1,
        complectName: 'Базовый',
        withConsalting: false,
        complectType: 'base',
        abs: false,
        supplyNumber: 5,
        supplyName: 'Интернет 5 ОД',
        supplyType: 'internet',
        quantityForKp: '5 ОД',
        contractCoefficient: 1,
        contract,
        supply,
        type: 'garant',
    },
    currentSupply: supply,
});

const setOf = (sum: number) => ({
    id: 1,
    show: true,
    rows: { garant: [row(sum)] },
    total: [row(sum)],
});

/** Полное валидное тело: все блоки, которые шлёт фронт. */
const validBody = (patch: Record<string, unknown> = {}) => ({
    domain: DOMAIN,
    operationId: OPERATION_ID,
    dealId: 105819,
    companyId: 4021,
    requesterUserId: '447',
    providerId: 15,
    clientType: 'org',
    supply,
    recipient: { name: 'Иван', inn: '7707083893' },
    contractType: 'lic',
    contract,
    sets: { general: [setOf(45000)], alternative: [setOf(7000)] },
    invoice: {
        needGeneralInvoice: true,
        needManyInvoices: false,
        invoiceDate: '2026-12-17',
        invoiceNumber: '112-551',
    },
    manager: { name: 'Пётр' },
    complect: [],
    ...patch,
});

const verify = (token: string): AuthJwtPayload => {
    const session = SESSIONS[token];
    if (!session) throw new Error('invalid');
    return session;
};

describe('POST konstructor/invoices/generate', () => {
    const generateUseCase = { execute: jest.fn() };
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [KonstructorInvoiceApiController],
            providers: [
                PortalSessionGuard,
                { provide: KonstructorInvoiceApiUseCase, useValue: {} },
                {
                    provide: KonstructorInvoiceGenerateUseCase,
                    useValue: generateUseCase,
                },
                { provide: AuthTokenService, useValue: { verify } },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: false,
                        portalSession: { guardMode: 'report' },
                    },
                },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalPipes(createGlobalValidationPipe());
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => generateUseCase.execute.mockReset());

    it('метки guard: проверка всегда (enforce), «Смотреть как…» закрыт', () => {
        const handler = Object.getOwnPropertyDescriptor(
            KonstructorInvoiceApiController.prototype,
            'generate',
        )?.value as object;

        expect(Reflect.getMetadata(PORTAL_SESSION_ENFORCE_KEY, handler)).toBe(
            true,
        );
        expect(Reflect.getMetadata(PORTAL_SESSION_VIEW_AS_KEY, handler)).toBe(
            false,
        );
    });

    it('без токена: 401 даже в режиме report', async () => {
        await request(app.getHttpServer() as App)
            .post('/konstructor/invoices/generate')
            .send({ domain: DOMAIN })
            .expect(401);

        expect(generateUseCase.execute).not.toHaveBeenCalled();
    });

    it('автор берётся из сессии: use-case получает bitrixUserId сессии', async () => {
        // тело не проходит валидацию DTO целиком: проверяем вызов метода напрямую
        const controller = new KonstructorInvoiceApiController(
            {} as KonstructorInvoiceApiUseCase,
            generateUseCase as unknown as KonstructorInvoiceGenerateUseCase,
        );
        generateUseCase.execute.mockResolvedValue({ invoices: [] });
        const dto = {
            domain: DOMAIN,
            requesterUserId: '999',
        } as unknown as Parameters<typeof controller.generate>[0];

        await controller.generate(dto, '447');

        expect(generateUseCase.execute).toHaveBeenCalledWith(dto, '447');
    });

    describe('тело запроса с настоящим ValidationPipe', () => {
        const post = (body: object, token = 'own-portal') =>
            request(app.getHttpServer() as App)
                .post('/konstructor/invoices/generate')
                .set('Authorization', `Bearer ${token}`)
                .send(body);

        it('полное валидное тело: вложенные поля переживают whitelist', async () => {
            generateUseCase.execute.mockResolvedValue({ invoices: [] });

            await post(validBody()).expect(200);

            const [dto, actor] = generateUseCase.execute.mock.calls[0] as [
                Record<string, any>,
                string,
            ];
            expect(actor).toBe('447');
            expect(dto.operationId).toBe(OPERATION_ID);
            expect(dto.sets.general[0].total[0].price.sum).toBe(45000);
            expect(dto.sets.general[0].rows.garant[0].price.sum).toBe(45000);
            expect(dto.sets.alternative[0].total[0].price.sum).toBe(7000);
            expect(dto.invoice).toEqual({
                needGeneralInvoice: true,
                needManyInvoices: false,
                invoiceDate: '2026-12-17',
                invoiceNumber: '112-551',
            });
            expect(dto.supply.code).toBe('internet_5');
            expect(dto.recipient.inn).toBe('7707083893');
            expect(dto.contract.portalMeasure.bitrixId).toBe('9');
        });

        it('лишние поля тела срезаются, а isByPresentationInvoices не требуется', async () => {
            generateUseCase.execute.mockResolvedValue({ invoices: [] });

            await post(
                validBody({
                    unknownField: 1,
                    invoice: {
                        needGeneralInvoice: true,
                        needManyInvoices: true,
                        isByPresentationInvoices: true,
                    },
                }),
            ).expect(200);

            const [dto] = generateUseCase.execute.mock.calls[0] as [
                Record<string, any>,
            ];
            expect(dto.unknownField).toBeUndefined();
            expect(dto.invoice.isByPresentationInvoices).toBeUndefined();
        });

        it.each([
            ['числом', 501],
            ['строкой цифр', '501'],
        ])(
            'managerUserId %s доходит до use-case числом',
            async (_name, managerUserId) => {
                generateUseCase.execute.mockResolvedValue({ invoices: [] });

                await post(validBody({ managerUserId })).expect(200);

                const [dto] = generateUseCase.execute.mock.calls[0] as [
                    Record<string, any>,
                ];
                expect(dto.managerUserId).toBe(501);
            },
        );

        it('без managerUserId тело проходит, как у старого фронта', async () => {
            generateUseCase.execute.mockResolvedValue({ invoices: [] });

            await post(validBody()).expect(200);

            const [dto] = generateUseCase.execute.mock.calls[0] as [
                Record<string, any>,
            ];
            expect(dto.managerUserId).toBeUndefined();
        });

        it.each([
            ['без operationId', { operationId: undefined }],
            ['managerUserId ноль', { managerUserId: 0 }],
            ['managerUserId не число', { managerUserId: 'Петров' }],
            ['operationId не UUID', { operationId: 'abc' }],
            ['providerId ноль', { providerId: 0 }],
            ['providerId дробный', { providerId: 1.5 }],
            ['cancelInvoiceIds не UUID', { cancelInvoiceIds: ['row-old'] }],
            [
                'cancelInvoiceIds больше 20',
                {
                    cancelInvoiceIds: Array.from(
                        { length: 21 },
                        (_unused, index) =>
                            `2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b${String(index).padStart(2, '0')}`,
                    ),
                },
            ],
            [
                'больше семи наборов для сравнения',
                {
                    sets: {
                        general: [setOf(1)],
                        alternative: Array.from({ length: 8 }, () => setOf(1)),
                    },
                },
            ],
            [
                'больше 20 общих наборов',
                {
                    sets: {
                        general: Array.from({ length: 21 }, () => setOf(1)),
                        alternative: [],
                    },
                },
            ],
            ['нет блока invoice', { invoice: undefined }],
            ['нет флагов счёта', { invoice: { invoiceNumber: '1' } }],
            ['нет блока sets', { sets: undefined }],
            ['нет блока supply', { supply: undefined }],
            ['нет блока manager', { manager: undefined }],
            ['нет блока contract', { contract: undefined }],
        ])('плохое тело (%s): 400', async (_name, patch) => {
            await post(validBody(patch)).expect(400);

            expect(generateUseCase.execute).not.toHaveBeenCalled();
        });

        it('чужой domain: 403, use-case не вызывается', async () => {
            await post(validBody({ domain: 'other.bitrix24.ru' })).expect(403);

            expect(generateUseCase.execute).not.toHaveBeenCalled();
        });

        it('чужой requesterUserId: 403, use-case не вызывается', async () => {
            await post(validBody({ requesterUserId: '999' })).expect(403);

            expect(generateUseCase.execute).not.toHaveBeenCalled();
        });
    });

    it('параметр actorUserId ручки читает bitrixUserId из сессии', () => {
        const args = Reflect.getMetadata(
            '__routeArguments__',
            KonstructorInvoiceApiController,
            'generate',
        ) as Record<string, { data?: string }> | undefined;
        expect(
            Object.values(args ?? {}).some(arg => arg.data === 'bitrixUserId'),
        ).toBe(true);
    });
});
