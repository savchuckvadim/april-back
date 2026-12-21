// use-case берёт сервис журнала, а тот тянет конвертеры из бареля @lib/shared
import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    INVOICE_STATUS,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    InvoicePayLinkProviders,
    InvoicePayLinkRepository,
    InvoicePayLinkSettingsService,
    InvoicePayLinkTimelineService,
    PayLinkProviderError,
    type InvoicePayLink,
} from '../../invoice-pay-link';
import {
    DOMAIN,
    INVOICE_ID,
    payInvoice,
} from '../../invoice-pay-link/__tests__/pay-invoice.fixture';
import {
    InvoicePayLinkUseCase,
    maskEmail,
} from '../use-cases/invoice-pay-link.use-case';

const dto = { domain: DOMAIN, dealId: 105819, email: 'client@example.ru' };

const stored = (patch: Partial<InvoicePayLink> = {}): InvoicePayLink => ({
    id: 'link-1',
    portalId: 1,
    invoiceId: INVOICE_ID,
    provider: 'april_connect',
    siteKey: 'april',
    externalId: INVOICE_ID,
    payUrl: 'https://pay/stored',
    qrUrl: null,
    status: 'pending',
    customerEmail: 'client@example.ru',
    amount: 45000,
    createdByUserId: 447,
    createdAt: new Date('2026-12-21T09:00:00Z'),
    updatedAt: new Date('2026-12-21T09:00:00Z'),
    ...patch,
});

const codeOf = async (promise: Promise<unknown>): Promise<string> => {
    const error: unknown = await promise.catch((e: unknown) => e);
    expect(error).toBeInstanceOf(UserInputException);
    return (error as UserInputException).details.code ?? '';
};

describe('InvoicePayLinkUseCase', () => {
    const invoices = {
        findById: jest.fn(),
        findPortalId: jest.fn(),
        isEnabled: jest.fn(),
    };
    const settings = { read: jest.fn() };
    const provider = { code: 'april_connect', create: jest.fn() };
    const providers = { forPortal: jest.fn() };
    const links = { findByInvoice: jest.fn(), create: jest.fn() };
    const timeline = { comment: jest.fn() };
    let useCase: InvoicePayLinkUseCase;
    let warn: jest.SpyInstance;
    let error: jest.SpyInstance;

    beforeEach(() => {
        invoices.findById.mockReset().mockResolvedValue(payInvoice());
        invoices.findPortalId.mockReset().mockResolvedValue(1);
        invoices.isEnabled.mockReset().mockResolvedValue(true);
        settings.read
            .mockReset()
            .mockResolvedValue({ enabled: true, siteKeyOverrides: {} });
        provider.create.mockReset().mockResolvedValue({
            payUrl: 'https://pay/new',
            qrUrl: 'https://pay/new.png',
            status: 'pending',
            externalId: INVOICE_ID,
        });
        providers.forPortal.mockReset().mockReturnValue(provider);
        links.findByInvoice.mockReset().mockResolvedValue(null);
        links.create.mockReset().mockImplementation((input: object) =>
            Promise.resolve({
                link: {
                    id: 'link-new',
                    ...input,
                    createdAt: new Date('2026-12-21T10:00:00Z'),
                    updatedAt: new Date('2026-12-21T10:00:00Z'),
                },
                created: true,
            }),
        );
        timeline.comment.mockReset().mockResolvedValue(true);
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        error = jest.spyOn(Logger.prototype, 'error').mockImplementation();
        useCase = new InvoicePayLinkUseCase(
            invoices as unknown as KonstructorInvoiceService,
            settings as unknown as InvoicePayLinkSettingsService,
            providers as unknown as InvoicePayLinkProviders,
            links as unknown as InvoicePayLinkRepository,
            timeline as unknown as InvoicePayLinkTimelineService,
        );
    });

    afterEach(() => {
        jest.restoreAllMocks();
    });

    it('маска почты: первая буква локальной части и домен', () => {
        expect(maskEmail('anna@example.ru')).toBe('a***@example.ru');
        expect(maskEmail('нет-собаки')).toBe('***');
    });

    describe('успех', () => {
        it('ссылка по счёту: запрос сервису, запись, комментарий в сделку', async () => {
            const result = await useCase.create(INVOICE_ID, dto, '447');

            expect(provider.create).toHaveBeenCalledWith({
                externalId: INVOICE_ID,
                siteKey: 'april',
                invoiceNumber: '112-551',
                amount: 45000,
                customerEmail: 'client@example.ru',
                description: 'Оплата по счёту № 112-551 от 16.12.2026',
                dealId: 105819,
            });
            expect(links.create).toHaveBeenCalledWith(
                expect.objectContaining({
                    portalId: 1,
                    invoiceId: INVOICE_ID,
                    provider: 'april_connect',
                    siteKey: 'april',
                    externalId: INVOICE_ID,
                    payUrl: 'https://pay/new',
                    customerEmail: 'client@example.ru',
                    amount: 45000,
                    createdByUserId: 447,
                }),
            );
            expect(timeline.comment).toHaveBeenCalledWith({
                domain: DOMAIN,
                dealId: 105819,
                invoiceNumber: '112-551',
                payUrl: 'https://pay/new',
                userId: 447,
            });
            expect(result).toEqual({
                payUrl: 'https://pay/new',
                qrUrl: 'https://pay/new.png',
                status: 'pending',
                email: 'client@example.ru',
                amount: 45000,
                createdAt: '2026-12-21T10:00:00.000Z',
                stale: false,
                warnings: [],
            });
        });

        it('почта с пробелами по краям проходит и обрезается', async () => {
            await useCase.create(
                INVOICE_ID,
                { ...dto, email: ' a@b.ru ' },
                '447',
            );
            expect(provider.create).toHaveBeenCalledWith(
                expect.objectContaining({ customerEmail: 'a@b.ru' }),
            );
        });

        it('частично оплаченный счёт: ссылка на остаток', async () => {
            invoices.findById.mockResolvedValue(
                payInvoice({ status: INVOICE_STATUS.partial, paidSum: 15000 }),
            );
            await useCase.create(INVOICE_ID, dto, '447');
            expect(provider.create).toHaveBeenCalledWith(
                expect.objectContaining({ amount: 30000 }),
            );
            expect(links.create).toHaveBeenCalledWith(
                expect.objectContaining({ amount: 30000 }),
            );
        });

        it('организация выбирается по ИНН поставщика, в том числе из карты портала', async () => {
            invoices.findById.mockResolvedValue(
                payInvoice({ providerInn: '262900156801' }),
            );
            await useCase.create(INVOICE_ID, dto, '447');
            expect(provider.create).toHaveBeenCalledWith(
                expect.objectContaining({ siteKey: 'ip' }),
            );

            invoices.findById.mockResolvedValue(
                payInvoice({ providerInn: '7707083894' }),
            );
            settings.read.mockResolvedValue({
                enabled: true,
                siteKeyOverrides: { '7707083894': 'kavkaz' },
            });
            await useCase.create(INVOICE_ID, dto, '447');
            expect(provider.create).toHaveBeenLastCalledWith(
                expect.objectContaining({ siteKey: 'kavkaz' }),
            );
        });

        it('автор берётся только из сессии: пустой id даёт null', async () => {
            await useCase.create(INVOICE_ID, dto, undefined);
            expect(links.create).toHaveBeenCalledWith(
                expect.objectContaining({ createdByUserId: null }),
            );
            expect(timeline.comment).toHaveBeenCalledWith(
                expect.objectContaining({ userId: null }),
            );
        });

        it('комментарий в сделку не записался: ссылка отдана, в ответе предупреждение', async () => {
            timeline.comment.mockResolvedValue(false);
            const result = await useCase.create(INVOICE_ID, dto, '447');
            expect(result.payUrl).toBe('https://pay/new');
            expect(result.warnings).toEqual([
                'Ссылка создана, но комментарий в сделку не записан',
            ]);
        });

        it('сервис сообщает «оплачена»: предупреждение и без комментария в сделку', async () => {
            provider.create.mockResolvedValue({
                payUrl: 'https://pay/new',
                qrUrl: null,
                status: 'paid',
                externalId: INVOICE_ID,
            });
            const result = await useCase.create(INVOICE_ID, dto, '447');
            expect(timeline.comment).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                'Сервис оплат сообщает, что ссылка уже оплачена: проверьте поступление',
            ]);
        });

        it('сервис вернул незнакомый статус: предупреждение, комментарий пишется', async () => {
            provider.create.mockResolvedValue({
                payUrl: 'https://pay/new',
                qrUrl: null,
                status: 'unknown',
                externalId: INVOICE_ID,
            });
            const result = await useCase.create(INVOICE_ID, dto, '447');
            expect(timeline.comment).toHaveBeenCalledTimes(1);
            expect(result.warnings).toEqual([
                'Сервис оплат вернул незнакомый статус ссылки',
            ]);
        });

        it('запись в базу не удалась: ссылка отдаётся с предупреждением, в лог только код ошибки', async () => {
            const dbError = Object.assign(
                new Error(
                    'Invalid value for argument customerEmail: client@example.ru',
                ),
                { code: 'P2000' },
            );
            links.create.mockRejectedValue(dbError);
            const result = await useCase.create(INVOICE_ID, dto, '447');
            expect(result.payUrl).toBe('https://pay/new');
            expect(result.warnings).toContain(
                'Ссылка выдана, но не сохранилась: при следующем нажатии будет запрошена заново',
            );
            const lines = (warn.mock.calls as unknown[][]).flat().join(' ');
            expect(lines).toContain('P2000');
            expect(lines).not.toContain('client@example.ru');
        });

        it('двойной клик: строку создал другой запрос — комментарий не пишем', async () => {
            links.create.mockImplementation((input: object) =>
                Promise.resolve({
                    link: stored({ payUrl: 'https://pay/other', ...input }),
                    created: false,
                }),
            );
            const result = await useCase.create(INVOICE_ID, dto, '447');
            expect(timeline.comment).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([]);
        });
    });

    describe('повторный вызов', () => {
        it('ссылка есть, сумма и почта те же (регистр не важен): без похода наружу и без записи', async () => {
            links.findByInvoice.mockResolvedValue(stored());
            const result = await useCase.create(
                INVOICE_ID,
                { ...dto, email: ' Client@Example.ru ' },
                '447',
            );
            expect(provider.create).not.toHaveBeenCalled();
            expect(links.create).not.toHaveBeenCalled();
            expect(timeline.comment).not.toHaveBeenCalled();
            expect(result).toEqual({
                payUrl: 'https://pay/stored',
                qrUrl: null,
                status: 'pending',
                email: 'client@example.ru',
                amount: 45000,
                createdAt: '2026-12-21T09:00:00.000Z',
                stale: false,
                warnings: [],
            });
        });

        it('другая почта: сохранённая ссылка и предупреждение с маской, сервис и база не задействованы', async () => {
            links.findByInvoice.mockResolvedValue(
                stored({ customerEmail: 'anna@old.ru' }),
            );
            const result = await useCase.create(INVOICE_ID, dto, '447');
            expect(provider.create).not.toHaveBeenCalled();
            expect(links.create).not.toHaveBeenCalled();
            expect(timeline.comment).not.toHaveBeenCalled();
            expect(result.email).toBe('anna@old.ru');
            expect(result.warnings).toEqual([
                'Ссылка уже выдана, чек придёт на почту, указанную при первой выдаче: a***@old.ru',
            ]);
        });

        it('сумма изменилась после выдачи: PAY_LINK_AMOUNT_CHANGED с суммами, наружу и в базу не ходим', async () => {
            links.findByInvoice.mockResolvedValue(stored({ amount: 45000 }));
            invoices.findById.mockResolvedValue(
                payInvoice({ status: INVOICE_STATUS.partial, paidSum: 15000 }),
            );
            const caught: unknown = await useCase
                .create(INVOICE_ID, dto, '447')
                .catch((e: unknown) => e);
            expect(caught).toBeInstanceOf(UserInputException);
            expect(caught).toMatchObject({
                details: { code: 'PAY_LINK_AMOUNT_CHANGED' },
            });
            const message = (caught as Error).message;
            expect(message).toContain('прежняя ссылка на 45');
            expect(message).toContain('на остаток 30');
            expect(message).toContain('сообщите клиенту сумму вручную');
            expect(provider.create).not.toHaveBeenCalled();
            expect(links.create).not.toHaveBeenCalled();
        });

        it('сумма с копейками считается равной с допуском в копейку', async () => {
            links.findByInvoice.mockResolvedValue(
                stored({ amount: 45000.004 }),
            );
            await expect(
                useCase.create(INVOICE_ID, dto, '447'),
            ).resolves.toMatchObject({ payUrl: 'https://pay/stored' });
        });
    });

    describe('отказы', () => {
        it('настройка выключена: PAY_LINK_DISABLED, дальше ничего не читаем', async () => {
            settings.read.mockResolvedValue({
                enabled: false,
                siteKeyOverrides: {},
            });
            await expect(
                codeOf(useCase.create(INVOICE_ID, dto, '447')),
            ).resolves.toBe('PAY_LINK_DISABLED');
            expect(invoices.findById).not.toHaveBeenCalled();
            expect(provider.create).not.toHaveBeenCalled();
        });

        it('журнал счетов выключен: PAY_LINK_JOURNAL_DISABLED', async () => {
            invoices.isEnabled.mockResolvedValue(false);
            await expect(
                codeOf(useCase.create(INVOICE_ID, dto, '447')),
            ).resolves.toBe('PAY_LINK_JOURNAL_DISABLED');
            expect(invoices.findById).not.toHaveBeenCalled();
        });

        it.each([
            ['счёта нет', null, 1, 105819],
            ['счёт чужого портала', payInvoice({ portalId: 2 }), 1, 105819],
            ['портала по домену нет', payInvoice(), null, 105819],
            ['счёт другой сделки', payInvoice(), 1, 999],
        ])(
            '%s: PAY_LINK_INVOICE_NOT_FOUND',
            async (_name, found, portalId, dealId) => {
                invoices.findById.mockResolvedValue(found);
                invoices.findPortalId.mockResolvedValue(portalId);
                await expect(
                    codeOf(
                        useCase.create(INVOICE_ID, { ...dto, dealId }, '447'),
                    ),
                ).resolves.toBe('PAY_LINK_INVOICE_NOT_FOUND');
                expect(provider.create).not.toHaveBeenCalled();
            },
        );

        it.each([
            ['не физлицо', { clientType: 'org' }, 'PAY_LINK_NOT_INDIVIDUAL'],
            ['адвокат', { clientType: 'advokat' }, 'PAY_LINK_NOT_INDIVIDUAL'],
            [
                'оплачен',
                { status: INVOICE_STATUS.paid },
                'PAY_LINK_STATUS_NOT_ALLOWED',
            ],
            [
                'аннулирован',
                { status: INVOICE_STATUS.cancelled },
                'PAY_LINK_STATUS_NOT_ALLOWED',
            ],
            [
                'версия заменена',
                { supersededAt: new Date('2026-12-17T00:00:00Z') },
                'PAY_LINK_SUPERSEDED',
            ],
            [
                'поставщик не сопоставлен',
                { providerInn: '7707083893' },
                'PAY_LINK_PROVIDER_UNKNOWN',
            ],
            [
                'остаток нулевой',
                { status: INVOICE_STATUS.partial, paidSum: 45000 },
                'PAY_LINK_NOTHING_TO_PAY',
            ],
        ])('%s: %s', async (_name, patch, code) => {
            invoices.findById.mockResolvedValue(payInvoice(patch));
            await expect(
                codeOf(useCase.create(INVOICE_ID, dto, '447')),
            ).resolves.toBe(code);
            expect(provider.create).not.toHaveBeenCalled();
            expect(links.create).not.toHaveBeenCalled();
        });

        it.each(['', 'без-собаки', 'a b@c.ru', 'a@b', 'a@@b.ru', 'a..b@c.ru'])(
            'почта «%s»: PAY_LINK_INVALID_EMAIL',
            async email => {
                await expect(
                    codeOf(
                        useCase.create(INVOICE_ID, { ...dto, email }, '447'),
                    ),
                ).resolves.toBe('PAY_LINK_INVALID_EMAIL');
                expect(provider.create).not.toHaveBeenCalled();
            },
        );

        it('сумма больше предела сервера оплат: PAY_LINK_REJECTED до запроса', async () => {
            invoices.findById.mockResolvedValue(
                payInvoice({ sum: 10_000_000.01 }),
            );
            const caught: unknown = await useCase
                .create(INVOICE_ID, dto, '447')
                .catch((e: unknown) => e);
            expect(caught).toMatchObject({
                message: 'Сумма больше допустимой для оплаты по ссылке',
                details: { code: 'PAY_LINK_REJECTED' },
            });
            expect(provider.create).not.toHaveBeenCalled();
        });
    });

    describe('сбой сервиса оплат', () => {
        const fail = (kind: 'unavailable' | 'rejected' | 'not_configured') =>
            provider.create.mockRejectedValue(
                new PayLinkProviderError(kind, 'сбой', `Err_${kind}`),
            );

        it('сеть, 5xx, неверный ответ: PAY_LINK_UNAVAILABLE; ссылка и комментарий не пишутся', async () => {
            fail('unavailable');
            const caught: unknown = await useCase
                .create(INVOICE_ID, dto, '447')
                .catch((e: unknown) => e);
            expect(caught).toBeInstanceOf(UserInputException);
            expect(caught).toMatchObject({
                details: { code: 'PAY_LINK_UNAVAILABLE' },
                message: 'Сервис оплат не отвечает, попробуйте позже',
            });
            expect(links.create).not.toHaveBeenCalled();
            expect(timeline.comment).not.toHaveBeenCalled();
        });

        it('сервис не принял данные: PAY_LINK_REJECTED со своим текстом', async () => {
            fail('rejected');
            const caught: unknown = await useCase
                .create(INVOICE_ID, dto, '447')
                .catch((e: unknown) => e);
            expect(caught).toMatchObject({
                details: { code: 'PAY_LINK_REJECTED' },
            });
            expect((caught as Error).message).toContain('не принял данные');
        });

        it('ключ или адрес не настроены или ключ отклонён: PAY_LINK_NOT_CONFIGURED про ключ в настройках вендора', async () => {
            fail('not_configured');
            const caught: unknown = await useCase
                .create(INVOICE_ID, dto, '447')
                .catch((e: unknown) => e);
            expect(caught).toMatchObject({
                details: { code: 'PAY_LINK_NOT_CONFIGURED' },
            });
            expect((caught as Error).message).toContain('настройках вендора');
        });

        it('в лог одна строка: error раз в 30 минут на вид сбоя, дальше warn', async () => {
            fail('unavailable');
            await useCase.create(INVOICE_ID, dto, '447').catch(() => undefined);
            await useCase.create(INVOICE_ID, dto, '447').catch(() => undefined);
            expect(error).toHaveBeenCalledTimes(1);
            expect(warn).toHaveBeenCalledTimes(1);
            expect(error).toHaveBeenCalledWith(
                expect.stringContaining('Err_unavailable'),
            );
        });

        it('в логе нет почты клиента', async () => {
            fail('unavailable');
            await useCase.create(INVOICE_ID, dto, '447').catch(() => undefined);
            const lines = [
                ...(error.mock.calls as unknown[][]),
                ...(warn.mock.calls as unknown[][]),
            ]
                .flat()
                .join(' ');
            expect(lines).not.toContain('client@example.ru');
        });

        it('чужая ошибка (баг кода) уходит как есть, не маскируется под сбой сервиса', async () => {
            provider.create.mockRejectedValue(new TypeError('баг'));
            await expect(
                useCase.create(INVOICE_ID, dto, '447'),
            ).rejects.toBeInstanceOf(TypeError);
        });

        it('счёт не трогается: у журнала вызываются только чтения', async () => {
            fail('unavailable');
            await useCase.create(INVOICE_ID, dto, '447').catch(() => undefined);
            expect(Object.keys(invoices).sort()).toEqual([
                'findById',
                'findPortalId',
                'isEnabled',
            ]);
        });
    });
});
