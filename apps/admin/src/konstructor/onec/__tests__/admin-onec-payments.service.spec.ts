// сервис матчинга тянет барель @lib/shared, а он — декораторы class-validator
import 'reflect-metadata';
import type {
    IssuedInvoice,
    IssuedNumberMatch,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { normalizeInvoiceNumber } from '@app/konstructor/modules/konstructor-invoice/lib/normalize-invoice-number';
import type { OnecCatalogService } from '@app/konstructor/modules/onec-catalog';
import {
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentMatchService,
    type OnecPaymentRecord,
    type OnecPaymentService,
} from '@app/konstructor/modules/onec-exchange';
import type { OnecPaymentRepository } from '@app/konstructor/modules/onec-exchange/repositories/onec-payment.repository';
import type { OnecInvoicePaymentPublisher } from '@app/konstructor/modules/onec-exchange/services/onec-invoice-payment-publisher.service';
import { AdminOnecPaymentsService } from '../services/admin-onec-payments.service';

const invoice = (
    id: string,
    number: string,
    patch: Partial<IssuedInvoice> = {},
): IssuedInvoice =>
    ({
        id,
        portalId: 1,
        dealId: 37898,
        number,
        version: 1,
        supersededAt: null,
        sum: 50432,
        paidSum: null,
        status: 'issued',
        complectTitle: 'Гарант-Офис',
        supplyTitle: 'Интернет',
        clientInn: '7708450296',
        providerInn: '2629006843',
        issuedAt: new Date('2026-12-13T00:00:00Z'),
        ...patch,
    }) as IssuedInvoice;

const payment = (
    id: string,
    patch: Partial<OnecPaymentRecord> = {},
): OnecPaymentRecord => ({
    id,
    portalId: 1,
    paymentId: `guid-${id}`,
    status: ONEC_PAYMENT_STATUS.paid,
    number: '245',
    paymentDate: new Date('2026-12-13T00:00:00Z'),
    inn: '7708450296',
    orgInn: null,
    sum: 50432,
    purpose: null,
    invoiceId: null,
    state: ONEC_PAYMENT_STATE.unmatched,
    matchType: null,
    invoices: [],
    error: null,
    receivedAt: new Date('2026-12-13T09:00:00Z'),
    processedAt: null,
    ...patch,
});

describe('AdminOnecPaymentsService: страница оплат', () => {
    const journal = [
        invoice('g1', 'Г1-15'),
        // счёт другого клиента: оплата третьим лицом
        invoice('third', 'СТ-15', { clientInn: '1111111111' }),
        invoice('open', '112-7000', { clientInn: '7707083893' }),
    ];

    const setup = (records: OnecPaymentRecord[]) => {
        const invoices = {
            matchIssuedNumbers: jest.fn(
                (_portalId: number, candidates: readonly string[]) => {
                    const wanted = new Set(
                        candidates.map(normalizeInvoiceNumber),
                    );
                    return Promise.resolve(
                        journal
                            .filter(item =>
                                wanted.has(normalizeInvoiceNumber(item.number)),
                            )
                            .map<IssuedNumberMatch>(item => ({
                                key: normalizeInvoiceNumber(item.number),
                                number: item.number,
                                providerInn: item.providerInn,
                            })),
                    );
                },
            ),
            findByNumbers: jest.fn(
                (_portalId: number, numbers: readonly string[]) =>
                    Promise.resolve(
                        journal.filter(item => numbers.includes(item.number)),
                    ),
            ),
            findOpenByClientInns: jest.fn(
                (_portalId: number, inns: readonly string[]) =>
                    Promise.resolve(
                        journal.filter(
                            item =>
                                item.clientInn !== null &&
                                inns.includes(item.clientInn),
                        ),
                    ),
            ),
        };
        const payments = {
            listRecords: jest
                .fn()
                .mockResolvedValue({ items: records, total: records.length }),
            operationOf: jest.fn((record: OnecPaymentRecord) =>
                Promise.resolve({ operationId: record.id }),
            ),
        };
        const matcher = new OnecPaymentMatchService(
            {} as OnecPaymentRepository,
            invoices as unknown as KonstructorInvoiceService,
            {} as OnecInvoicePaymentPublisher,
        );
        const service = new AdminOnecPaymentsService(
            payments as unknown as OnecPaymentService,
            matcher,
            invoices as unknown as KonstructorInvoiceService,
            {} as OnecCatalogService,
        );
        return { service, invoices };
    };

    it('номера всех платежей сверяются одним запросом, счета страницы читаются по одному запросу', async () => {
        const ctx = setup([
            payment('a', { purpose: 'Оплата по счёту № Г1-15' }),
            payment('b', { purpose: 'по сч. ct-15', inn: '7708450296' }),
            payment('c', { purpose: 'Оплата за услуги', inn: '7707083893' }),
        ]);

        const page = await ctx.service.list(
            1,
            {},
            {
                page: 1,
                pageSize: 20,
                skip: 0,
                take: 20,
            },
        );

        expect(ctx.invoices.matchIssuedNumbers).toHaveBeenCalledTimes(1);
        expect(ctx.invoices.findByNumbers).toHaveBeenCalledTimes(1);
        expect(ctx.invoices.findOpenByClientInns).toHaveBeenCalledTimes(1);
        expect(ctx.invoices.findOpenByClientInns).toHaveBeenCalledWith(1, [
            '7707083893',
        ]);
        expect(page.items.map(item => item.candidates.map(c => c.id))).toEqual([
            ['g1'],
            ['third'],
            ['open'],
        ]);
    });

    it('счёт, выставленный другому клиенту, — кандидат ручной привязки', async () => {
        const ctx = setup([payment('b', { purpose: 'по сч. CT-15' })]);

        const page = await ctx.service.list(
            1,
            {},
            {
                page: 1,
                pageSize: 20,
                skip: 0,
                take: 20,
            },
        );

        expect(page.items[0].refs).toEqual([
            expect.objectContaining({ number: 'СТ-15', source: 'purpose' }),
        ]);
        expect(page.items[0].candidates).toEqual([
            expect.objectContaining({ id: 'third', clientInn: '1111111111' }),
        ]);
    });
});
