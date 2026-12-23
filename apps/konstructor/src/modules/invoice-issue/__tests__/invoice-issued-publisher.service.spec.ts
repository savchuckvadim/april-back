import 'reflect-metadata';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { KONSTRUCTOR_INVOICES_ISSUED } from '@app/konstructor/modules/konstructor-invoice';
import type { SalesDocumentFlowService } from '@app/konstructor/modules/sales-document-flow/services/sales-document-flow.service';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';
import { InvoiceIssuedPublisherService } from '../services/invoice-issued-publisher.service';

const SOURCE = {
    domain: 'p.bitrix24.ru',
    dealId: 10,
    userId: 5,
    providerId: 3,
};

const invoice = (
    patch: Partial<IPreparedDocument> = {},
): IPreparedDocument => ({
    link: 'https://srv/invoice.pdf',
    name: 'Счёт',
    type: 'invoice',
    absolutePath: '/s/invoice.pdf',
    invoice: {
        number: '1-1',
        setKind: 'general',
        setIndex: 0,
        sum: 100,
        rows: [],
        complectCode: null,
        complectTitle: null,
        contractType: null,
        supplyTitle: null,
        clientInn: null,
        clientName: null,
        clientType: null,
    },
    ...patch,
});

const make = (withEvents = true) => {
    const publish = jest.fn().mockResolvedValue(true);
    const emit = jest.fn();
    const service = new InvoiceIssuedPublisherService(
        { publish } as unknown as SalesDocumentFlowService,
        withEvents ? ({ emit } as unknown as EventEmitter2) : undefined,
    );
    return { service, publish, emit };
};

describe('InvoiceIssuedPublisherService', () => {
    describe('buildEvent', () => {
        it('ссылка из сделки и id файла Диска попадают в счёт события', () => {
            const { service } = make();

            const event = service.buildEvent(SOURCE, [invoice()], {
                links: ['https://b24/disk/1'],
                diskFileIds: [77],
            });

            expect(event?.invoices[0]).toEqual(
                expect.objectContaining({
                    number: '1-1',
                    fileUrl: 'https://b24/disk/1',
                    diskFileId: 77,
                }),
            );
        });

        it('нет ссылки сделки: берётся ссылка сервера, id Диска null', () => {
            const { service } = make();

            const event = service.buildEvent(SOURCE, [invoice()], {
                links: [null],
            });

            expect(event?.invoices[0]).toEqual(
                expect.objectContaining({
                    fileUrl: 'https://srv/invoice.pdf',
                    diskFileId: null,
                }),
            );
        });

        it('счёт без метки: события нет', () => {
            const { service } = make();

            expect(
                service.buildEvent(SOURCE, [invoice({ invoice: undefined })], {
                    links: [],
                }),
            ).toBeNull();
        });
    });

    describe('emitIssued', () => {
        it('бросает событие журнала', () => {
            const { service, emit } = make();

            service.emitIssued(SOURCE, [invoice()], { links: [] });

            expect(emit).toHaveBeenCalledWith(
                KONSTRUCTOR_INVOICES_ISSUED,
                expect.objectContaining({ dealId: 10 }),
            );
        });

        it('запрос КП с managerUserId: менеджер счёта в событии рядом с автором', () => {
            const { service, emit } = make();

            service.emitIssued({ ...SOURCE, managerUserId: 501 }, [invoice()], {
                links: [],
            });

            expect(emit).toHaveBeenCalledWith(
                KONSTRUCTOR_INVOICES_ISSUED,
                expect.objectContaining({ userId: 5, managerUserId: 501 }),
            );
        });

        it('без EventEmitter2 (админка) молчит', () => {
            const { service } = make(false);

            expect(() =>
                service.emitIssued(SOURCE, [invoice()], { links: [] }),
            ).not.toThrow();
        });
    });

    describe('publishSalesFlow', () => {
        const input = {
            salesFlow: true,
            domain: 'p.bitrix24.ru',
            userId: 5,
            companyId: 7,
            dealId: 10,
            sources: [],
        };

        it('КП и счёт: оба вида', async () => {
            const { service, publish } = make();

            await service.publishSalesFlow(input, {
                withOffer: true,
                withInvoice: true,
            });

            expect(publish).toHaveBeenCalledWith(
                expect.objectContaining({ kinds: ['offer', 'invoice'] }),
            );
        });

        it('только счёт: вид «счёт»', async () => {
            const { service, publish } = make();

            await service.publishSalesFlow(input, {
                withOffer: false,
                withInvoice: true,
            });

            expect(publish).toHaveBeenCalledWith(
                expect.objectContaining({ kinds: ['invoice'] }),
            );
        });

        it('без salesFlow ничего не уходит', async () => {
            const { service, publish } = make();

            await service.publishSalesFlow(
                { ...input, salesFlow: undefined },
                { withOffer: true, withInvoice: false },
            );

            expect(publish).not.toHaveBeenCalled();
        });
    });
});
