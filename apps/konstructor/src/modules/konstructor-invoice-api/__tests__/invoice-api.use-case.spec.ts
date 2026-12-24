// use-case берёт сервис журнала, а тот тянет конвертеры из бареля @lib/shared
import 'reflect-metadata';
import { ForbiddenException, NotFoundException } from '@nestjs/common';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    IssuedInvoice,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { InvoicePayLinkViewService } from '../../invoice-pay-link';
import { KonstructorInvoiceApiUseCase } from '../use-cases/invoice-api.use-case';

const DOMAIN = 'april-garant.bitrix24.ru';

const invoice = (patch: Partial<IssuedInvoice> = {}): IssuedInvoice => ({
    id: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
    portalId: 1,
    domain: DOMAIN,
    dealId: 105819,
    variantSmartId: 5231,
    userId: 447,
    managerUserId: null,
    providerRqId: 15,
    providerName: 'ООО «Гарант-Офис»',
    providerInn: '7701234567',
    number: '112-551',
    issuedAt: new Date('2026-12-16T00:00:00Z'),
    clientInn: '7707083893',
    clientName: 'ООО «Ромашка»',
    clientType: 'org',
    sum: 45000,
    setKind: INVOICE_SET_KIND.general,
    setIndex: 0,
    complectCode: 'office',
    complectTitle: 'Офис',
    contractType: 'paid',
    supplyTitle: 'Интернет 3 ОД',
    rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
    fileUrl: 'https://x/disk/1',
    diskFileId: 9001,
    status: INVOICE_STATUS.issued,
    paidAt: null,
    paidSum: null,
    cancelledAt: null,
    cancelledByUserId: null,
    fingerprint: 'f'.repeat(64),
    version: 2,
    supersededAt: new Date('2026-12-16T10:00:00Z'),
    snapshot: null,
    ...patch,
});

const FLAGS = { canCancel: true, canRestore: false, canRemove: false };

describe('KonstructorInvoiceApiUseCase', () => {
    let service: {
        isEnabled: jest.Mock;
        findPortalId: jest.Mock;
        findByDeal: jest.Mock;
        findById: jest.Mock;
        actionsOf: jest.Mock;
        cancel: jest.Mock;
        payLinkedIds: jest.Mock;
        restore: jest.Mock;
        remove: jest.Mock;
    };
    let payLinks: { describe: jest.Mock };
    let useCase: KonstructorInvoiceApiUseCase;

    beforeEach(() => {
        service = {
            isEnabled: jest.fn().mockResolvedValue(true),
            findPortalId: jest.fn().mockResolvedValue(1),
            findByDeal: jest.fn(),
            findById: jest.fn(),
            actionsOf: jest.fn().mockResolvedValue(FLAGS),
            cancel: jest.fn(),
            payLinkedIds: jest.fn().mockResolvedValue(new Set()),
            restore: jest.fn(),
            remove: jest.fn(),
        };
        payLinks = { describe: jest.fn().mockResolvedValue(new Map()) };
        useCase = new KonstructorInvoiceApiUseCase(
            service as unknown as KonstructorInvoiceService,
            payLinks as unknown as InvoicePayLinkViewService,
        );
    });

    describe('list', () => {
        it('элемент списка: поля счёта, версия, заменённость и действия', async () => {
            service.findByDeal.mockResolvedValue([
                { invoice: invoice(), actions: FLAGS },
            ]);

            const result = await useCase.list({
                domain: DOMAIN,
                dealId: 105819,
                variantSmartId: 5231,
            });

            expect(service.findByDeal).toHaveBeenCalledWith(1, 105819, 5231);
            expect(result.items).toEqual([
                expect.objectContaining({
                    id: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
                    number: '112-551',
                    version: 2,
                    superseded: true,
                    issuedAt: '2026-12-16T00:00:00.000Z',
                    variantSmartId: 5231,
                    setKind: 'general',
                    setIndex: 0,
                    complectTitle: 'Офис',
                    sum: 45000,
                    rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
                    fileUrl: 'https://x/disk/1',
                    status: 'issued',
                    paidAt: null,
                    cancelledAt: null,
                    canCancel: true,
                    canRestore: false,
                    canRemove: false,
                    payLink: null,
                    payLinkAvailable: false,
                }),
            ]);
        });

        it('ссылка на оплату и признак кнопки берутся одним вызовом на весь список', async () => {
            const first = invoice();
            const second = invoice({
                id: 'b0000000-0000-4000-8000-000000000002',
            });
            service.findByDeal.mockResolvedValue([
                { invoice: first, actions: FLAGS },
                { invoice: second, actions: FLAGS },
            ]);
            const link = {
                payUrl: 'https://pay/x',
                qrUrl: null,
                status: 'pending',
                email: 'a@b.ru',
                createdAt: '2026-12-21T09:00:00.000Z',
            };
            payLinks.describe.mockResolvedValue(
                new Map([
                    [first.id, { payLink: link, payLinkAvailable: true }],
                    [second.id, { payLink: null, payLinkAvailable: false }],
                ]),
            );

            const result = await useCase.list({
                domain: DOMAIN,
                dealId: 105819,
            });

            expect(payLinks.describe).toHaveBeenCalledTimes(1);
            expect(payLinks.describe).toHaveBeenCalledWith(DOMAIN, [
                first,
                second,
            ]);
            expect(result.items[0]).toMatchObject({
                payLink: link,
                payLinkAvailable: true,
            });
            expect(result.items[1]).toMatchObject({
                payLink: null,
                payLinkAvailable: false,
            });
        });

        it('журнал на портале выключен — пустой список, в базу не ходим', async () => {
            service.isEnabled.mockResolvedValue(false);

            await expect(
                useCase.list({ domain: DOMAIN, dealId: 1 }),
            ).resolves.toEqual({ items: [] });
            expect(service.findByDeal).not.toHaveBeenCalled();
        });

        it('портала по домену нет — пустой список', async () => {
            service.findPortalId.mockResolvedValue(null);

            await expect(
                useCase.list({ domain: DOMAIN, dealId: 1 }),
            ).resolves.toEqual({ items: [] });
        });
    });

    describe('действия', () => {
        const dto = {
            domain: DOMAIN,
            dealId: 105819,
            requesterUserId: '447',
        };

        it('аннулирование: автор из тела, в ответе обновлённый счёт', async () => {
            const row = invoice({ status: INVOICE_STATUS.cancelled });
            service.findById.mockResolvedValue(invoice());
            service.cancel.mockResolvedValue(row);
            service.actionsOf.mockResolvedValue({
                canCancel: false,
                canRestore: true,
                canRemove: true,
            });

            const result = await useCase.cancel(row.id, dto, '447');

            expect(service.cancel).toHaveBeenCalledWith(row.id, 447);
            expect(result).toMatchObject({
                status: 'cancelled',
                canRestore: true,
                canRemove: true,
            });
        });

        it('аннулирование счёта со ссылкой на оплату: предупреждение в ответе', async () => {
            const row = invoice({ status: INVOICE_STATUS.cancelled });
            service.findById.mockResolvedValue(invoice());
            service.cancel.mockResolvedValue(row);
            service.payLinkedIds.mockResolvedValue(new Set([row.id]));

            const result = await useCase.cancel(row.id, dto, '447');

            expect(result.warnings).toEqual([
                'По счёту № 112-551 выдана ссылка на оплату, она продолжает работать: предупредите клиента.',
            ]);
        });

        it('аннулирование без ссылки: предупреждений нет', async () => {
            const row = invoice({ status: INVOICE_STATUS.cancelled });
            service.findById.mockResolvedValue(invoice());
            service.cancel.mockResolvedValue(row);

            await expect(
                useCase.cancel(row.id, dto, '447'),
            ).resolves.toMatchObject({ warnings: [] });
        });

        it('возврат: обновлённый счёт', async () => {
            service.findById.mockResolvedValue(invoice());
            service.restore.mockResolvedValue(invoice());

            await expect(
                useCase.restore(
                    '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
                    dto,
                    '447',
                ),
            ).resolves.toMatchObject({ number: '112-551', canCancel: true });
            expect(service.restore).toHaveBeenCalledWith(
                '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
                447,
            );
        });

        it('удаление: removed true', async () => {
            service.findById.mockResolvedValue(invoice());
            service.remove.mockResolvedValue(invoice());

            await expect(
                useCase.remove(
                    '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
                    dto,
                    '447',
                ),
            ).resolves.toEqual({ removed: true });
        });

        it.each([
            ['чужая сделка', { dealId: 999 }, {}],
            ['чужой портал', {}, { portalId: 2 }],
        ])(
            '%s: 404, действие не выполнено',
            async (_label, dtoPatch, rowPatch) => {
                service.findById.mockResolvedValue(invoice(rowPatch));

                await expect(
                    useCase.cancel('x', { ...dto, ...dtoPatch }, '447'),
                ).rejects.toBeInstanceOf(NotFoundException);
                expect(service.cancel).not.toHaveBeenCalled();
            },
        );

        it('счёта нет: 404', async () => {
            service.findById.mockResolvedValue(null);

            await expect(
                useCase.remove('x', dto, '447'),
            ).rejects.toBeInstanceOf(NotFoundException);
            expect(service.remove).not.toHaveBeenCalled();
        });

        it('журнал выключен: 403 на любое действие', async () => {
            service.isEnabled.mockResolvedValue(false);

            await expect(
                useCase.cancel('x', dto, '447'),
            ).rejects.toBeInstanceOf(ForbiddenException);
            await expect(
                useCase.restore('x', dto, '447'),
            ).rejects.toBeInstanceOf(ForbiddenException);
            await expect(
                useCase.remove('x', dto, '447'),
            ).rejects.toBeInstanceOf(ForbiddenException);
            expect(service.findById).not.toHaveBeenCalled();
        });

        it('автор берётся из сессии, а не из тела запроса', async () => {
            service.findById.mockResolvedValue(invoice());
            service.cancel.mockResolvedValue(invoice());

            await useCase.cancel(
                'x',
                { ...dto, requesterUserId: '999' },
                '447',
            );

            expect(service.cancel).toHaveBeenCalledWith('x', 447);
        });

        it('в сессии нет пользователя или он не число: действие без автора', async () => {
            service.findById.mockResolvedValue(invoice());
            service.cancel.mockResolvedValue(invoice());

            await useCase.cancel('x', dto, undefined);
            await useCase.cancel('x', dto, 'abc');

            expect(service.cancel).toHaveBeenNthCalledWith(1, 'x', null);
            expect(service.cancel).toHaveBeenNthCalledWith(2, 'x', null);
        });
    });
});
