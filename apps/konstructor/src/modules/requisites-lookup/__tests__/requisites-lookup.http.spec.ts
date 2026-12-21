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
import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { GlobalExceptionFilter } from '@lib/core/filters/global-exception.filter';
import { ResponseInterceptor } from '@lib/core/interceptors/response.interceptor';
import {
    DadataAuthError,
    DadataClient,
    DadataKeyNotConfiguredError,
    DadataNetworkError,
    DadataRateLimitError,
    type OrganizationRequisites,
} from '@lib/dadata';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { RequisitesLookupController } from '../controllers/requisites-lookup.controller';
import { RequisitesLookupUseCase } from '../use-cases/requisites-lookup.use-case';

/**
 * Настоящие фильтр, интерцептор и ValidationPipe приложения: форма успеха
 * {resultCode, data} и форма ошибки {resultCode, message, code}.
 */
const DOMAIN = 'april-garant.bitrix24.ru';
const INN = '7707083893';

const SESSION: AuthJwtPayload = {
    sub: `portal:${DOMAIN}:447`,
    login: `447@${DOMAIN}`,
    role: Role.CLIENT,
    domain: DOMAIN,
    bitrixUserId: '447',
    isAdmin: false,
};

const party = {
    type: 'LEGAL',
    branchType: 'MAIN',
    inn: INN,
    kpp: '770701001',
    ogrn: '1027700132195',
    fullName: 'ОБЩЕСТВО',
    shortName: 'ООО',
    opf: 'ООО',
    address: 'г Москва',
    director: null,
    person: null,
    registrationDate: null,
    okpo: null,
    oktmo: null,
    okved: null,
    status: 'ACTIVE',
} as OrganizationRequisites;

describe('konstructor/requisites: формы ответов', () => {
    const dadata = { findPartyByInn: jest.fn(), findBankByBic: jest.fn() };
    const appSettings = { resolve: jest.fn() };
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [RequisitesLookupController],
            providers: [
                PortalSessionGuard,
                RequisitesLookupUseCase,
                { provide: DadataClient, useValue: dadata },
                { provide: PortalAppSettingsService, useValue: appSettings },
                {
                    provide: AuthTokenService,
                    useValue: { verify: () => SESSION },
                },
                {
                    provide: AUTH_OPTIONS,
                    useValue: {
                        enabled: false,
                        portalSession: { guardMode: 'enforce' },
                    },
                },
            ],
        }).compile();
        app = moduleRef.createNestApplication();
        app.useGlobalInterceptors(new ResponseInterceptor());
        app.useGlobalFilters(new GlobalExceptionFilter());
        app.useGlobalPipes(createGlobalValidationPipe());
        await app.init();
    });

    afterAll(async () => {
        await app.close();
    });

    beforeEach(() => {
        dadata.findPartyByInn.mockReset();
        dadata.findBankByBic.mockReset();
        appSettings.resolve
            .mockReset()
            .mockResolvedValue({ requisitesLookupEnabled: true });
    });

    const lookup = (body: Record<string, unknown>) =>
        request(app.getHttpServer() as App)
            .post('/konstructor/requisites/lookup')
            .set('Authorization', 'Bearer t')
            .send({ domain: DOMAIN, ...body });

    it('успех: {resultCode: 0, data: {items}}', async () => {
        dadata.findPartyByInn.mockResolvedValue([party]);
        const res = await lookup({ inn: INN });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({
            resultCode: 0,
            data: { items: [{ inn: INN, kpp: '770701001' }] },
        });
    });

    it('успех банка: {resultCode: 0, data: {bank: null}}', async () => {
        dadata.findBankByBic.mockResolvedValue(null);
        const res = await request(app.getHttpServer() as App)
            .post('/konstructor/requisites/bank')
            .set('Authorization', 'Bearer t')
            .send({ domain: DOMAIN, bic: '044525225' });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({ resultCode: 0, data: { bank: null } });
    });

    it.each([
        [
            'неверный ввод',
            { inn: '123' },
            undefined,
            'REQUISITES_INVALID_INPUT',
        ],
        ['пустой запрос', {}, undefined, 'REQUISITES_INVALID_INPUT'],
        ['поиск выключен', { inn: INN }, 'off', 'REQUISITES_DISABLED'],
        [
            'ключ не настроен',
            { inn: INN },
            new DadataKeyNotConfiguredError(),
            'REQUISITES_NOT_CONFIGURED',
        ],
        [
            'всплеск 429',
            { inn: INN },
            new DadataRateLimitError(),
            'REQUISITES_RATE_LIMIT',
        ],
        [
            '403 DaData',
            { inn: INN },
            new DadataAuthError(403),
            'REQUISITES_UNAVAILABLE',
        ],
        [
            'сеть',
            { inn: INN },
            new DadataNetworkError(true),
            'REQUISITES_UNAVAILABLE',
        ],
    ])('%s: {resultCode: 1, message, code}', async (_n, body, cause, code) => {
        if (cause === 'off') {
            appSettings.resolve.mockResolvedValue({
                requisitesLookupEnabled: false,
            });
        } else if (cause instanceof Error) {
            dadata.findPartyByInn.mockRejectedValue(cause);
        }
        const res = await lookup(body);
        expect(res.status).toBe(400);
        expect(res.body).toEqual({
            resultCode: 1,
            message: expect.any(String) as string,
            code,
        });
    });
});
