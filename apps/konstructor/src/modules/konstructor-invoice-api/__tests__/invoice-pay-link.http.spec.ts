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
import { KonstructorInvoiceService } from '@app/konstructor/modules/konstructor-invoice';
import {
    InvoicePayLinkProviders,
    InvoicePayLinkRepository,
    InvoicePayLinkSettingsService,
    InvoicePayLinkTimelineService,
    PayLinkProviderError,
} from '../../invoice-pay-link';
import {
    DOMAIN,
    INVOICE_ID,
    payInvoice,
} from '../../invoice-pay-link/__tests__/pay-invoice.fixture';
import { InvoicePayLinkController } from '../controllers/invoice-pay-link.controller';
import { InvoicePayLinkUseCase } from '../use-cases/invoice-pay-link.use-case';

/**
 * Настоящие фильтр, интерцептор и ValidationPipe приложения: форма успеха
 * {resultCode, data} и форма ошибки {resultCode, message, code}.
 */
const SESSION: AuthJwtPayload = {
    sub: `portal:${DOMAIN}:447`,
    login: `447@${DOMAIN}`,
    role: Role.CLIENT,
    domain: DOMAIN,
    bitrixUserId: '447',
    isAdmin: false,
};

describe('POST konstructor/invoices/:id/pay-link: формы ответов', () => {
    const invoices = {
        findById: jest.fn(),
        findPortalId: jest.fn(),
        isEnabled: jest.fn(),
    };
    const settings = { read: jest.fn() };
    const provider = { code: 'april_connect', create: jest.fn() };
    const links = { findByInvoice: jest.fn(), create: jest.fn() };
    const timeline = { comment: jest.fn() };
    let app: INestApplication;

    beforeAll(async () => {
        const moduleRef = await Test.createTestingModule({
            controllers: [InvoicePayLinkController],
            providers: [
                PortalSessionGuard,
                InvoicePayLinkUseCase,
                { provide: KonstructorInvoiceService, useValue: invoices },
                { provide: InvoicePayLinkSettingsService, useValue: settings },
                {
                    provide: InvoicePayLinkProviders,
                    useValue: { forPortal: () => provider },
                },
                { provide: InvoicePayLinkRepository, useValue: links },
                { provide: InvoicePayLinkTimelineService, useValue: timeline },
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
        invoices.findById.mockReset().mockResolvedValue(payInvoice());
        invoices.findPortalId.mockReset().mockResolvedValue(1);
        invoices.isEnabled.mockReset().mockResolvedValue(true);
        settings.read
            .mockReset()
            .mockResolvedValue({ enabled: true, siteKeyOverrides: {} });
        provider.create.mockReset().mockResolvedValue({
            payUrl: 'https://pay/new',
            qrUrl: null,
            status: 'pending',
            externalId: INVOICE_ID,
        });
        links.findByInvoice.mockReset().mockResolvedValue(null);
        links.create.mockReset().mockImplementation((input: object) =>
            Promise.resolve({
                link: {
                    id: 'l1',
                    ...input,
                    createdAt: new Date('2026-12-21T10:00:00Z'),
                    updatedAt: new Date('2026-12-21T10:00:00Z'),
                },
                created: true,
            }),
        );
        timeline.comment.mockReset().mockResolvedValue(true);
    });

    const post = (id: string, body: Record<string, unknown>) =>
        request(app.getHttpServer() as App)
            .post(`/konstructor/invoices/${id}/pay-link`)
            .set('Authorization', 'Bearer t')
            .send({ domain: DOMAIN, ...body });

    it('успех: {resultCode: 0, data} с ссылкой и предупреждениями', async () => {
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: 'client@example.ru',
        });
        expect(res.status).toBe(200);
        expect(res.body).toEqual({
            resultCode: 0,
            data: {
                payUrl: 'https://pay/new',
                qrUrl: null,
                status: 'pending',
                email: 'client@example.ru',
                amount: 45000,
                createdAt: '2026-12-21T10:00:00.000Z',
                stale: false,
                warnings: [],
            },
        });
    });

    it('автор берётся из сессии, а не из тела', async () => {
        await post(INVOICE_ID, {
            dealId: 105819,
            email: 'client@example.ru',
            createdByUserId: 1,
        });
        expect(links.create).toHaveBeenCalledWith(
            expect.objectContaining({ createdByUserId: 447 }),
        );
    });

    it.each([
        ['почты нет', { dealId: 105819 }],
        ['сделки нет', { email: 'client@example.ru' }],
        ['сделка не число', { dealId: 'x', email: 'client@example.ru' }],
    ])('%s: 400 от валидации тела, сервис не вызван', async (_name, body) => {
        const res = await post(INVOICE_ID, body);
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ resultCode: 1 });
        expect(provider.create).not.toHaveBeenCalled();
    });

    it('почта не e-mail: 400 с кодом PAY_LINK_INVALID_EMAIL, сервис не вызван', async () => {
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: 'a..b@c.ru',
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
            resultCode: 1,
            code: 'PAY_LINK_INVALID_EMAIL',
        });
        expect(provider.create).not.toHaveBeenCalled();
    });

    it('почта с пробелами по краям проходит', async () => {
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: ' a@b.ru ',
        });
        expect(res.status).toBe(200);
        expect(res.body).toMatchObject({ data: { email: 'a@b.ru' } });
    });

    it('id в пути не uuid: 400', async () => {
        const res = await post('not-a-uuid', {
            dealId: 105819,
            email: 'client@example.ru',
        });
        expect(res.status).toBe(400);
        expect(provider.create).not.toHaveBeenCalled();
    });

    it('домен в теле не совпадает с сессией: guard отказывает', async () => {
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: 'client@example.ru',
            domain: 'other.bitrix24.ru',
        });
        expect(res.status).toBe(403);
        expect(provider.create).not.toHaveBeenCalled();
    });

    it('сервис оплат лёг: 400 {resultCode: 1, message, code: PAY_LINK_UNAVAILABLE}', async () => {
        provider.create.mockRejectedValue(
            new PayLinkProviderError(
                'unavailable',
                'сбой',
                'AprilConnectNetworkError',
            ),
        );
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: 'client@example.ru',
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
            resultCode: 1,
            message: 'Сервис оплат не отвечает, попробуйте позже',
            code: 'PAY_LINK_UNAVAILABLE',
        });
    });

    it('настройка выключена: код PAY_LINK_DISABLED', async () => {
        settings.read.mockResolvedValue({
            enabled: false,
            siteKeyOverrides: {},
        });
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: 'client@example.ru',
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({
            resultCode: 1,
            code: 'PAY_LINK_DISABLED',
        });
    });

    it('не физлицо: код PAY_LINK_NOT_INDIVIDUAL', async () => {
        invoices.findById.mockResolvedValue(payInvoice({ clientType: 'org' }));
        const res = await post(INVOICE_ID, {
            dealId: 105819,
            email: 'client@example.ru',
        });
        expect(res.status).toBe(400);
        expect(res.body).toMatchObject({ code: 'PAY_LINK_NOT_INDIVIDUAL' });
    });
});
