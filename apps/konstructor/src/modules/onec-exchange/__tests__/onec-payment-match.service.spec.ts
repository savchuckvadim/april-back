import { Logger } from '@nestjs/common';
import type {
    IssuedInvoice,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentMatchService } from '../services/onec-payment-match.service';
import { OnecPaymentRepository } from '../repositories/onec-payment.repository';
import { OnecInvoicePaymentPublisher } from '../services/onec-invoice-payment-publisher.service';
import { extractInvoiceNumbers } from '../lib/extract-invoice-numbers';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentRecord,
} from '../type/onec-payment.type';

const invoice = (id: string, number: string, sum = 45000): IssuedInvoice => ({
    id,
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    variantSmartId: null,
    providerRqId: 15,
    providerName: 'ООО фирма «Апрель»',
    providerInn: '2626006843',
    number,
    issuedAt: new Date('2026-12-01T00:00:00Z'),
    clientInn: '7707083893',
    clientName: 'ООО «Ромашка»',
    clientType: 'org',
    sum,
    setKind: 'general',
    setIndex: null,
    complectCode: 'office',
    complectTitle: 'ГАРАНТ-Офис',
    contractType: 'internet',
    supplyTitle: 'Интернет 3 ОД',
    rows: [],
    fileUrl: null,
    status: 'issued',
    paidAt: null,
    paidSum: null,
});

const record = (patch: Partial<OnecPaymentRecord> = {}): OnecPaymentRecord => ({
    id: 'op-1',
    portalId: 1,
    paymentId: 'guid-1',
    status: ONEC_PAYMENT_STATUS.paid,
    number: '77',
    paymentDate: new Date('2026-12-05T00:00:00Z'),
    inn: '7707083893',
    orgInn: '2626006843',
    sum: 45000,
    purpose: 'Оплата по счёту № 112-551 от 01.12.2026, без НДС',
    invoiceId: null,
    state: ONEC_PAYMENT_STATE.queued,
    matchType: null,
    invoices: [],
    error: null,
    receivedAt: new Date('2026-12-05T09:00:00Z'),
    processedAt: null,
    ...patch,
});

const makePayments = () => ({
    accept: jest.fn(),
    findById: jest.fn(),
    findForPortal: jest.fn(),
    list: jest.fn(),
    findMatchedPayment: jest.fn(),
    saveResult: jest.fn(),
});

const makeInvoices = () => ({
    findById: jest.fn(),
    findByNumber: jest.fn(),
    findCandidatesByInnAndSum: jest.fn(),
    // отметка возвращает строку журнала: по ней уходит событие в поток продаж
    markPaid: jest.fn((id: string) => Promise.resolve(invoice(id, id))),
    markUnpaid: jest.fn((id: string) => Promise.resolve(invoice(id, id))),
});

describe('extractInvoiceNumbers', () => {
    it('номер из счетов 1С и из назначения платежа, без повторов', () => {
        expect(
            extractInvoiceNumbers({
                invoices: [{ number: '112-551' }, { number: ' 112-552 ' }],
                purpose: 'Оплата по счетам № 112-551, №112-553; № 112-554.',
            }),
        ).toEqual(['112-551', '112-552', '112-553', '112-554']);
    });

    it('нет ни счетов, ни «№» — номеров нет', () => {
        expect(
            extractInvoiceNumbers({
                invoices: [],
                purpose: 'Оплата за услуги',
            }),
        ).toEqual([]);
        expect(
            extractInvoiceNumbers({ invoices: null, purpose: null }),
        ).toEqual([]);
    });
});

describe('OnecPaymentMatchService', () => {
    let payments: ReturnType<typeof makePayments>;
    let invoices: ReturnType<typeof makeInvoices>;
    let publisher: { publish: jest.Mock };
    let service: OnecPaymentMatchService;

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        payments = makePayments();
        invoices = makeInvoices();
        publisher = { publish: jest.fn().mockResolvedValue(undefined) };
        service = new OnecPaymentMatchService(
            payments as unknown as OnecPaymentRepository,
            invoices as unknown as KonstructorInvoiceService,
            publisher as unknown as OnecInvoicePaymentPublisher,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it('номер из назначения платежа находит счёт поставщика — оплата отмечена', async () => {
        payments.findById.mockResolvedValue(record());
        invoices.findByNumber.mockResolvedValue([invoice('inv-1', '112-551')]);

        await service.process('op-1');

        expect(invoices.findByNumber).toHaveBeenCalledWith(
            1,
            '112-551',
            '2626006843',
        );
        expect(invoices.markPaid).toHaveBeenCalledWith(
            'inv-1',
            new Date('2026-12-05T00:00:00Z'),
            45000,
        );
        expect(payments.saveResult).toHaveBeenCalledWith('op-1', {
            state: ONEC_PAYMENT_STATE.matched,
            matchType: ONEC_MATCH_TYPE.number,
            invoiceId: 'inv-1',
            error: null,
        });
    });

    it('с ИНН организации не нашлось — ищем номер по порталу', async () => {
        payments.findById.mockResolvedValue(record());
        invoices.findByNumber
            .mockResolvedValueOnce([])
            .mockResolvedValueOnce([invoice('inv-1', '112-551')]);

        await service.process('op-1');

        expect(invoices.findByNumber).toHaveBeenLastCalledWith(1, '112-551');
        expect(invoices.markPaid).toHaveBeenCalledTimes(1);
    });

    it('номера нет — один неоплаченный счёт клиента на ту же сумму', async () => {
        payments.findById.mockResolvedValue(
            record({ purpose: 'Оплата за услуги' }),
        );
        invoices.findCandidatesByInnAndSum.mockResolvedValue([
            invoice('inv-2', '112-550'),
        ]);

        await service.process('op-1');

        expect(invoices.findCandidatesByInnAndSum).toHaveBeenCalledWith(
            1,
            '7707083893',
            45000,
        );
        expect(payments.saveResult).toHaveBeenCalledWith(
            'op-1',
            expect.objectContaining({
                state: ONEC_PAYMENT_STATE.matched,
                matchType: ONEC_MATCH_TYPE.innSum,
                invoiceId: 'inv-2',
            }),
        );
    });

    it('несколько счетов на ту же сумму — гадать нельзя, оплата не распознана', async () => {
        payments.findById.mockResolvedValue(record({ purpose: null }));
        invoices.findCandidatesByInnAndSum.mockResolvedValue([
            invoice('inv-2', '112-550'),
            invoice('inv-3', '112-549'),
        ]);

        await service.process('op-1');

        expect(invoices.markPaid).not.toHaveBeenCalled();
        expect(payments.saveResult).toHaveBeenCalledWith(
            'op-1',
            expect.objectContaining({ state: ONEC_PAYMENT_STATE.unmatched }),
        );
    });

    it('одно поступление за два счёта: у каждого своя сумма из 1С', async () => {
        payments.findById.mockResolvedValue(
            record({
                purpose: null,
                sum: 75000,
                invoices: [
                    { number: '112-551', sum: 45000 },
                    { number: '112-552', sum: 30000 },
                ],
            }),
        );
        invoices.findByNumber.mockImplementation(
            (_portalId: number, number: string) =>
                Promise.resolve([invoice(`inv-${number}`, number)]),
        );

        await service.process('op-1');

        expect(invoices.markPaid).toHaveBeenCalledWith(
            'inv-112-551',
            expect.any(Date),
            45000,
        );
        expect(invoices.markPaid).toHaveBeenCalledWith(
            'inv-112-552',
            expect.any(Date),
            30000,
        );
    });

    it('отмена снимает оплату с того счёта, что закрыла оплата этого платежа', async () => {
        payments.findById.mockResolvedValue(
            record({ status: ONEC_PAYMENT_STATUS.cancelled }),
        );
        payments.findMatchedPayment.mockResolvedValue(
            record({
                invoiceId: 'inv-1',
                matchType: ONEC_MATCH_TYPE.innSum,
                state: ONEC_PAYMENT_STATE.matched,
            }),
        );

        await service.process('op-1');

        expect(invoices.markUnpaid).toHaveBeenCalledWith('inv-1');
        expect(payments.saveResult).toHaveBeenCalledWith(
            'op-1',
            expect.objectContaining({
                state: ONEC_PAYMENT_STATE.matched,
                invoiceId: 'inv-1',
            }),
        );
    });

    it('отмена без найденной оплаты — снимать нечего', async () => {
        payments.findById.mockResolvedValue(
            record({ status: ONEC_PAYMENT_STATUS.cancelled }),
        );
        payments.findMatchedPayment.mockResolvedValue(null);

        await service.process('op-1');

        expect(invoices.markUnpaid).not.toHaveBeenCalled();
        expect(payments.saveResult).toHaveBeenCalledWith(
            'op-1',
            expect.objectContaining({ state: ONEC_PAYMENT_STATE.unmatched }),
        );
    });

    it('об отмеченном счёте уходит событие в поток продаж', async () => {
        payments.findById.mockResolvedValue(record());
        invoices.findByNumber.mockResolvedValue([invoice('inv-1', '112-551')]);

        await service.process('op-1');

        expect(publisher.publish).toHaveBeenCalledWith(
            expect.objectContaining({ id: 'op-1' }),
            expect.objectContaining({ id: 'inv-1' }),
            ONEC_PAYMENT_STATUS.paid,
        );
    });

    it('событие не поставилось — операция упала, найденный счёт сохранён для повтора', async () => {
        payments.findById.mockResolvedValue(record());
        invoices.findByNumber.mockResolvedValue([invoice('inv-1', '112-551')]);
        publisher.publish.mockRejectedValue(new Error('очередь недоступна'));

        await expect(service.process('op-1')).rejects.toThrow(
            'очередь недоступна',
        );
        expect(payments.saveResult).toHaveBeenLastCalledWith('op-1', {
            state: ONEC_PAYMENT_STATE.failed,
            matchType: ONEC_MATCH_TYPE.number,
            invoiceId: 'inv-1',
            error: 'очередь недоступна',
        });
    });

    it('повтор берёт уже найденный счёт и не ищет по ИНН и сумме', async () => {
        payments.findById.mockResolvedValue(
            record({
                purpose: null,
                invoiceId: 'inv-2',
                matchType: ONEC_MATCH_TYPE.innSum,
                state: ONEC_PAYMENT_STATE.failed,
            }),
        );
        invoices.findById.mockResolvedValue(invoice('inv-2', '112-550'));

        await service.process('op-1');

        expect(invoices.findCandidatesByInnAndSum).not.toHaveBeenCalled();
        expect(invoices.markPaid).toHaveBeenCalledWith(
            'inv-2',
            expect.any(Date),
            45000,
        );
        expect(publisher.publish).toHaveBeenCalledTimes(1);
    });

    it('сбой пишется в операцию и пробрасывается, чтобы очередь повторила', async () => {
        payments.findById.mockResolvedValue(record());
        invoices.findByNumber.mockRejectedValue(new Error('база недоступна'));

        await expect(service.process('op-1')).rejects.toThrow(
            'база недоступна',
        );
        expect(payments.saveResult).toHaveBeenCalledWith('op-1', {
            state: ONEC_PAYMENT_STATE.failed,
            matchType: null,
            invoiceId: null,
            error: 'база недоступна',
        });
    });
});
