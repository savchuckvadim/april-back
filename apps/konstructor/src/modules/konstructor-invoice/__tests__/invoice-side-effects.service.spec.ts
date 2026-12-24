import { Logger } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import { InvoiceSideEffectsService } from '../services/invoice-side-effects.service';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    IssuedInvoice,
} from '../type/konstructor-invoice.type';

const invoice = (patch: Partial<IssuedInvoice> = {}): IssuedInvoice => ({
    id: 'c0ffee00-0000-4000-8000-000000000001',
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    variantSmartId: 512,
    userId: null,
    managerUserId: null,
    providerRqId: 15,
    providerName: null,
    providerInn: null,
    number: '112-551',
    issuedAt: new Date('2026-12-05T00:00:00Z'),
    clientInn: null,
    clientName: null,
    clientType: null,
    sum: 45000,
    setKind: INVOICE_SET_KIND.general,
    setIndex: 0,
    complectCode: null,
    complectTitle: 'Офис',
    contractType: null,
    supplyTitle: null,
    rows: [],
    fileUrl: null,
    diskFileId: 9001,
    status: INVOICE_STATUS.cancelled,
    paidAt: null,
    paidSum: null,
    cancelledAt: null,
    cancelledByUserId: null,
    fingerprint: null,
    version: 1,
    supersededAt: null,
    snapshot: null,
    ...patch,
});

describe('InvoiceSideEffectsService', () => {
    const addTimelineComment = jest.fn();
    const markdeleted = jest.fn();
    const init = jest.fn();
    let service: InvoiceSideEffectsService;
    let warn: jest.SpyInstance;

    beforeEach(() => {
        addTimelineComment.mockReset().mockResolvedValue(undefined);
        markdeleted.mockReset().mockResolvedValue(undefined);
        init.mockReset().mockResolvedValue({
            bitrix: {
                timeline: { addTimelineComment },
                disk: { file: { markdeleted } },
            },
        });
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        service = new InvoiceSideEffectsService({
            init,
        } as unknown as PBXService);
    });

    afterEach(() => jest.restoreAllMocks());

    it('комментарий в таймлайн сделки: номер счёта, действие, автор', async () => {
        await service.commentOnDeal(invoice(), 'cancelled', 447);

        const [[comment]] = addTimelineComment.mock.calls as Array<
            [
                {
                    ENTITY_ID: number;
                    ENTITY_TYPE: string;
                    COMMENT: string;
                    AUTHOR_ID?: string;
                },
            ]
        >;
        expect(comment.ENTITY_ID).toBe(220625);
        expect(comment.ENTITY_TYPE).toBe('deal');
        expect(comment.AUTHOR_ID).toBe('447');
        expect(comment.COMMENT).toContain('112-551');
        expect(comment.COMMENT).toContain('аннулирован');
    });

    it.each([
        ['restored', 'возвращён в работу'],
        ['removed', 'удалён'],
    ] as const)('действие %s: «%s»', async (action, text) => {
        await service.commentOnDeal(invoice(), action, null);

        const [[comment]] = addTimelineComment.mock.calls as Array<
            [{ COMMENT: string; AUTHOR_ID?: string }]
        >;
        expect(comment.COMMENT).toContain(text);
        expect(comment).not.toHaveProperty('AUTHOR_ID');
    });

    it('сбой комментария не бросает исключение, пишется warn', async () => {
        addTimelineComment.mockRejectedValue(new Error('Битрикс недоступен'));

        await expect(
            service.commentOnDeal(invoice(), 'removed', 447),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('Битрикс недоступен'),
        );
    });

    it('файл на Диске помечается удалённым по id', async () => {
        await service.deleteDiskFile(invoice());

        expect(markdeleted).toHaveBeenCalledWith({ id: 9001 });
    });

    it('id файла неизвестен — Диск не трогаем', async () => {
        await service.deleteDiskFile(invoice({ diskFileId: null }));

        expect(init).not.toHaveBeenCalled();
        expect(markdeleted).not.toHaveBeenCalled();
    });

    it('сбой Диска не бросает исключение, пишется warn', async () => {
        markdeleted.mockRejectedValue(new Error('нет прав'));

        await expect(
            service.deleteDiskFile(invoice()),
        ).resolves.toBeUndefined();
        expect(warn).toHaveBeenCalledWith(expect.stringContaining('нет прав'));
    });
});
