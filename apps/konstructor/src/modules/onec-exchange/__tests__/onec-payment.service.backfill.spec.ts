import 'reflect-metadata';
import {
    InvoiceCancelledError,
    type IssuedInvoice,
    type KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import type { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import type { OnecPaymentRepository } from '../repositories/onec-payment.repository';
import type { OnecPaymentRecord } from '../type/onec-payment.type';
import { OnecPaymentService } from '../services/onec-payment.service';

const record = (id: string, invoiceId: string): OnecPaymentRecord =>
    ({
        id,
        paymentId: `guid-${id}`,
        invoiceId,
        sum: 100,
        paymentDate: null,
        receivedAt: new Date('2026-12-10T00:00:00Z'),
    }) as unknown as OnecPaymentRecord;

const invoice = (id: string): IssuedInvoice =>
    ({ id, paidSum: 100 }) as unknown as IssuedInvoice;

describe('OnecPaymentService.backfillAllocations', () => {
    const makeService = (reallocate: jest.Mock) => {
        const payments = {
            findMatchedPaid: jest
                .fn()
                .mockResolvedValue([
                    record('a', 'inv-a'),
                    record('b', 'inv-b'),
                    record('c', 'inv-c'),
                ]),
            hasCancelSince: jest.fn().mockResolvedValue(false),
        };
        const invoices = {
            findActiveAllocationsByPayment: jest.fn().mockResolvedValue([]),
            findById: jest.fn((id: string) => Promise.resolve(invoice(id))),
            reallocate,
        };
        return new OnecPaymentService(
            payments as unknown as OnecPaymentRepository,
            invoices as unknown as KonstructorInvoiceService,
            {} as QueueDispatcherService,
        );
    };

    it('аннулированный счёт пропускается и считается в skipped, остальные раскладываются', async () => {
        const reallocate = jest
            .fn()
            .mockResolvedValueOnce([])
            .mockRejectedValueOnce(new InvoiceCancelledError(['inv-b']))
            .mockResolvedValueOnce([]);

        const result = await makeService(reallocate).backfillAllocations(1);

        expect(result).toEqual({ allocated: 2, skipped: 1 });
        expect(reallocate).toHaveBeenCalledTimes(3);
    });

    it('другая ошибка обрывает цикл', async () => {
        const reallocate = jest.fn().mockRejectedValue(new Error('база'));

        await expect(
            makeService(reallocate).backfillAllocations(1),
        ).rejects.toThrow('база');
    });
});
