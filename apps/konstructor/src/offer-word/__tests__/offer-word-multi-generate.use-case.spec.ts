import { Test } from '@nestjs/testing';
import { EventEmitter2 } from '@nestjs/event-emitter';
import { AxiosError, InternalAxiosRequestConfig } from 'axios';
import { PBXService } from '@lib/pbx';
import { noteBitrixCallMethod } from '@lib/bitrix/core/base/bitrix-error-method.util';
import { InnerDealService } from '@app/konstructor/modules/inner-deal/services/inner-deal.service';
import { OfferTemplateService } from '@app/konstructor/modules/offer-template/offer-template';
import { WordTemplate } from '@app/konstructor/modules/offer-template/word';
import { InvoiceNumberGuardService } from '@app/konstructor/modules/invoice-number-guard';
import { makeNumberGuardMock } from '@app/konstructor/modules/invoice-number-guard/__tests__/fixtures/number-guard.mock';
import {
    KONSTRUCTOR_INVOICES_ISSUED,
    type InvoicesIssuedEvent,
} from '@app/konstructor/modules/konstructor-invoice';
import { InvoiceIssuedPublisherService } from '@app/konstructor/modules/invoice-issue';
import { SalesDocumentFlowService } from '@app/konstructor/modules/sales-document-flow/services/sales-document-flow.service';
import {
    captionRow,
    supplyDto,
} from '@app/konstructor/document-generate/supply/__tests__/supply-caption.fixtures';
import { IPreparedDocument } from '../interface/document.interface';
import {
    BitrixDocumentSaveFlowService,
    IDocumentSaveFlowData,
    IDocumentSaveFlowResult,
} from '../services/bitrix/bitrix-document-save-flow.service';
import {
    ITimeLineErrorData,
    OfferBxTimelineService,
} from '../services/bitrix/offer-bx-timeline.service';
import { OfferWordCoreGenerateService } from '../services/offer-word-core/offer-word-core-generate.service';
import { OfferWordMultiGenerateDto } from '../multi/dto/offer-word-multi-generate.dto';
import {
    IOfferWordMultiBuildResult,
    OfferWordMultiBuildService,
} from '../multi/services/offer-word-multi-build.service';
import { OfferWordMultiSupplyEnrichService } from '../multi/services/offer-word-multi-supply-enrich.service';
import { OfferWordMultiGenerateUseCase } from '../multi/use-cases/offer-word-multi-generate.use-case';

/**
 * Ручка generate-multi дополняет подписи поставок до сборки документов:
 * сборка получает запрос с уже дополненными подписями.
 */
const document: IPreparedDocument = {
    link: 'https://pdf/offer.pdf',
    name: 'КП',
    type: 'offer',
    absolutePath: '/tmp/offer.pdf',
};

const buildResult: IOfferWordMultiBuildResult = {
    template: new WordTemplate({}),
    renderData: {},
    offer: document,
    offers: [document],
    invoices: [],
    warnings: [],
    mode: 'single',
};

const saveResult: IDocumentSaveFlowResult = {
    portalFolderId: 5,
    documents: [{ link: document.link, name: document.name, type: 'offer' }],
    files: [],
};

const requestOf = (): OfferWordMultiGenerateDto =>
    Object.assign(new OfferWordMultiGenerateDto(), {
        templateId: '1',
        domain: 'test.bitrix24.ru',
        companyId: '3',
        dealId: '4',
        userId: 6,
        variants: [],
    });

const setup = async () => {
    const received = requestOf();
    const enriched = Object.assign(new OfferWordMultiGenerateDto(), {
        ...received,
        total: captionRow('Итого', supplyDto('internet_5', 5)),
    });

    const enrich = jest.fn<
        Promise<OfferWordMultiGenerateDto>,
        [OfferWordMultiGenerateDto]
    >(dto => Promise.resolve(dto === received ? enriched : dto));
    const build = jest
        .fn<Promise<IOfferWordMultiBuildResult>, [OfferWordMultiGenerateDto]>()
        .mockResolvedValue(buildResult);
    const sendErrorToBitrix = jest.fn<Promise<void>, [ITimeLineErrorData]>(() =>
        Promise.resolve(),
    );
    const sendDocumentToBitrix = jest.fn(() => Promise.resolve());
    const saveDocuments = jest.fn<
        Promise<IDocumentSaveFlowResult>,
        [IDocumentSaveFlowData]
    >(() => Promise.resolve(saveResult));
    const incrementTemplateCounter = jest.fn(() => Promise.resolve());
    const emit = jest.fn<boolean, [string, unknown]>(() => true);
    const numberGuard = makeNumberGuardMock();

    const moduleRef = await Test.createTestingModule({
        providers: [
            OfferWordMultiGenerateUseCase,
            { provide: PBXService, useValue: {} },
            {
                provide: OfferWordMultiBuildService,
                useValue: {
                    build,
                    // план счетов для сторожа номера
                    planInvoices: jest.fn(() => Promise.resolve([])),
                },
            },
            {
                provide: OfferWordMultiSupplyEnrichService,
                useValue: { enrich },
            },
            {
                provide: InnerDealService,
                useValue: {
                    setOfferTemplateByDomainAndDealId: jest.fn(() =>
                        Promise.resolve(),
                    ),
                },
            },
            {
                provide: OfferBxTimelineService,
                useValue: {
                    sendDocumentToBitrix,
                    sendErrorToBitrix,
                },
            },
            {
                provide: BitrixDocumentSaveFlowService,
                useValue: { saveDocuments },
            },
            {
                provide: OfferWordCoreGenerateService,
                useValue: {
                    removeSavedDocx: jest.fn(() => Promise.resolve()),
                },
            },
            {
                provide: OfferTemplateService,
                useValue: { incrementTemplateCounter },
            },
            { provide: InvoiceNumberGuardService, useValue: numberGuard },
            { provide: EventEmitter2, useValue: { emit } },
            {
                provide: SalesDocumentFlowService,
                useValue: { publish: jest.fn(() => Promise.resolve(false)) },
            },
            InvoiceIssuedPublisherService,
        ],
    }).compile();

    return {
        useCase: moduleRef.get(OfferWordMultiGenerateUseCase),
        received,
        enriched,
        enrich,
        build,
        sendErrorToBitrix,
        sendDocumentToBitrix,
        saveDocuments,
        incrementTemplateCounter,
        emit,
        numberGuard,
    };
};

/** Ошибка вызова Битрикса так, как её бросает BitrixCore: axios + метка метода. */
const bitrixError = (method: string, status: number, body: unknown) => {
    const error = new AxiosError(
        `Request failed with status code ${status}`,
        'ERR_BAD_REQUEST',
        undefined,
        undefined,
        {
            status,
            statusText: '',
            headers: {},
            config: {} as InternalAxiosRequestConfig,
            data: body,
        },
    );
    noteBitrixCallMethod(error, method);
    return error;
};

const lastReason = (
    sendErrorToBitrix: jest.Mock<Promise<void>, [ITimeLineErrorData]>,
): string => sendErrorToBitrix.mock.calls[0][0].reason;

describe('OfferWordMultiGenerateUseCase: подписи поставок', () => {
    it('сборка получает запрос после дополнения подписей', async () => {
        const { useCase, received, enriched, enrich, build } = await setup();

        const result = await useCase.execute(received);

        expect(enrich).toHaveBeenCalledTimes(1);
        expect(enrich).toHaveBeenCalledWith(received);
        expect(build).toHaveBeenCalledTimes(1);
        expect(build.mock.calls[0][0]).toBe(enriched);
        expect(result.link.link).toBe(document.link);
    });

    it('сбой дополнения сообщает в таймлайн и не доходит до сборки', async () => {
        const { useCase, received, enrich, build, sendErrorToBitrix } =
            await setup();
        enrich.mockRejectedValueOnce(new Error('справочник недоступен'));

        await expect(useCase.execute(received)).rejects.toThrow(
            'справочник недоступен',
        );

        expect(build).not.toHaveBeenCalled();
        expect(sendErrorToBitrix).toHaveBeenCalledTimes(1);
    });
});

/**
 * gsirk 26.11.2026, сделка 281275: Диск Битрикса отказал в сохранении файла, а
 * в сделку ушло безликое «Ошибка при создании документа». Теперь в комментарии
 * шаг и текст Битрикса.
 */
describe('OfferWordMultiGenerateUseCase: причина сбоя в сделке', () => {
    it('отказ Диска: комментарий называет шаг, код Битрикса и советует повторить', async () => {
        const { useCase, received, saveDocuments, sendErrorToBitrix } =
            await setup();
        const failure = bitrixError('disk.folder.uploadfile', 400, {
            error: 'DISK_FOLDER_22002',
            error_description:
                'Не удалось сохранить файл. (DISK_FOLDER_22002).',
        });
        saveDocuments.mockRejectedValueOnce(failure);

        await expect(useCase.execute(received)).rejects.toBe(failure);

        expect(sendErrorToBitrix).toHaveBeenCalledTimes(1);
        expect(sendErrorToBitrix).toHaveBeenCalledWith({
            domain: 'test.bitrix24.ru',
            companyId: '3',
            userId: 6,
            dealId: '4',
            reason: 'КП не сформировано: загрузка на Диск — Битрикс ответил «Не удалось сохранить файл» (DISK_FOLDER_22002). Повторите формирование.',
        });
    });

    it('сбой сборки: внутренняя ошибка без текста исключения', async () => {
        const { useCase, received, build, sendErrorToBitrix } = await setup();
        build.mockRejectedValueOnce(
            new Error("ENOENT: open '/srv/result/test/offer.docx'"),
        );

        await expect(useCase.execute(received)).rejects.toThrow('ENOENT');

        const reason = lastReason(sendErrorToBitrix);
        expect(reason).toBe(
            'КП не сформировано: сборка документа — внутренняя ошибка, подробности в журнале.',
        );
        expect(reason).not.toContain('/srv/');
    });

    it('сбой записи в таймлайн: шаг «запись в таймлайн сделки»', async () => {
        const { useCase, received, sendDocumentToBitrix, sendErrorToBitrix } =
            await setup();
        sendDocumentToBitrix.mockRejectedValueOnce(
            bitrixError('crm.timeline.comment.add', 403, {
                error: 'ACCESS_DENIED',
                error_description: 'Access denied',
            }),
        );

        await expect(useCase.execute(received)).rejects.toBeDefined();

        expect(lastReason(sendErrorToBitrix)).toBe(
            'КП не сформировано: запись в таймлайн сделки — Битрикс ответил «Access denied» (ACCESS_DENIED).',
        );
    });

    it('сбой после записи в сделку: КП уже у менеджера, текст об этом', async () => {
        const {
            useCase,
            received,
            incrementTemplateCounter,
            sendErrorToBitrix,
        } = await setup();
        incrementTemplateCounter.mockRejectedValueOnce(new Error('db down'));

        await expect(useCase.execute(received)).rejects.toThrow('db down');

        expect(lastReason(sendErrorToBitrix)).toBe(
            'КП сформировано и лежит в сделке, но завершающий шаг не выполнился: внутренняя ошибка, подробности в журнале.',
        );
    });

    it('комментарий не записался — наверх всё равно уходит исходная ошибка КП', async () => {
        const { useCase, received, saveDocuments, sendErrorToBitrix } =
            await setup();
        const failure = new Error('Диск недоступен');
        saveDocuments.mockRejectedValueOnce(failure);
        sendErrorToBitrix.mockRejectedValueOnce(new Error('портал недоступен'));

        await expect(useCase.execute(received)).rejects.toBe(failure);
    });

    it('успех: комментария об ошибке нет', async () => {
        const { useCase, received, sendErrorToBitrix } = await setup();

        await useCase.execute(received);

        expect(sendErrorToBitrix).not.toHaveBeenCalled();
    });
});

/** Счёт сборки: метка с номером и (необязательно) вариантом. */
const invoiceOf = (
    number: string,
    variantSmartId?: number,
): IPreparedDocument => ({
    link: `https://pdf/invoice-${number}.pdf`,
    name: `Счёт ${number}`,
    type: 'invoice',
    absolutePath: `/tmp/invoice-${number}.pdf`,
    invoice: {
        number,
        setKind: 'general',
        setIndex: 0,
        sum: 1000,
        rows: [],
        complectCode: null,
        complectTitle: null,
        contractType: null,
        supplyTitle: null,
        clientInn: null,
        clientName: null,
        clientType: null,
        ...(variantSmartId ? { variantSmartId } : {}),
    },
});

/** Результат сохранения в Битрикс: КП и счета, id файлов на Диске по порядку. */
const savedWith = (
    invoices: IPreparedDocument[],
    diskFileIds: Array<number | null>,
): IDocumentSaveFlowResult => ({
    portalFolderId: 5,
    documents: [
        { link: document.link, name: document.name, type: 'offer' as const },
        ...invoices.map(invoice => ({
            link: `https://disk/${invoice.name}`,
            name: invoice.name,
            type: 'invoice' as const,
        })),
    ],
    files: [],
    diskFileIds,
});

const issuedEventOf = (emit: jest.Mock): InvoicesIssuedEvent | undefined =>
    (emit.mock.calls as Array<[string, InvoicesIssuedEvent]>).find(
        ([name]) => name === KONSTRUCTOR_INVOICES_ISSUED,
    )?.[1];

describe('OfferWordMultiGenerateUseCase: сторож номера счёта', () => {
    /** Номер счёта и в запросе, и в дополненном запросе, который получит сборка. */
    const withInvoice = (ctx: {
        received: OfferWordMultiGenerateDto;
        enriched: OfferWordMultiGenerateDto;
    }) => {
        const invoice = { invoiceNumber: '15', needGeneralInvoice: true };
        Object.assign(ctx.enriched, { invoice });
        return Object.assign(ctx.received, { invoice });
    };

    it('сторож оставил номер — сборка и ответ с прежним номером', async () => {
        const ctx = await setup();
        const { useCase, build, numberGuard } = ctx;

        const result = await useCase.execute(withInvoice(ctx));

        expect(numberGuard.decide).toHaveBeenCalledTimes(1);
        expect(result.invoiceNumber).toBe('15');
        expect(build.mock.calls[0][0].invoice?.invoiceNumber).toBe('15');
        expect(result.warnings).toEqual([]);
    });

    it('сторож вернул новый номер — он в ответе, в запросе на сборку и в предупреждении', async () => {
        const ctx = await setup();
        const { useCase, build, numberGuard } = ctx;
        const warning = 'Номер 15 занят другим составом, счёт выдан под 16';
        numberGuard.decide.mockResolvedValueOnce({
            number: '16',
            renumbered: true,
            previousNumber: '15',
            warning,
        });

        const result = await useCase.execute(withInvoice(ctx));

        expect(result.invoiceNumber).toBe('16');
        expect(build.mock.calls[0][0].invoice?.invoiceNumber).toBe('16');
        expect(result.warnings).toContain(warning);
    });

    it('новый номер пишется в поле сделки после записи файлов в сделку', async () => {
        const ctx = await setup();
        const { useCase, numberGuard, saveDocuments, build } = ctx;
        numberGuard.decide.mockResolvedValueOnce({
            number: '16',
            renumbered: true,
            previousNumber: '15',
            warning: null,
        });
        const invoices = [invoiceOf('16')];
        build.mockResolvedValueOnce({ ...buildResult, invoices });
        saveDocuments.mockResolvedValueOnce(savedWith(invoices, [700, 701]));

        await useCase.execute(withInvoice(ctx));

        expect(numberGuard.writeDealNumber).toHaveBeenCalledWith(
            'test.bitrix24.ru',
            4,
            '16',
        );
        expect(saveDocuments.mock.invocationCallOrder[0]).toBeLessThan(
            numberGuard.writeDealNumber.mock.invocationCallOrder[0],
        );
    });

    it.each([
        ['номер пишется в его элемент', 77],
        ['элемента в запросе нет: номер только в ответе', undefined],
    ])(
        'следующий период отдела сервиса, сделка не тронута: %s',
        async (_title, serviceSmartId) => {
            const ctx = await setup();
            const { useCase, numberGuard, saveDocuments, build } = ctx;
            numberGuard.decide.mockResolvedValueOnce({
                number: '16',
                renumbered: true,
                previousNumber: '15',
                warning: null,
            });
            const invoices = [invoiceOf('16')];
            build.mockResolvedValueOnce({ ...buildResult, invoices });
            saveDocuments.mockResolvedValueOnce(
                savedWith(invoices, [700, 701]),
            );
            const dto = Object.assign(withInvoice(ctx), {
                isNextPeriod: true,
                serviceSmartId,
            });

            const result = await useCase.execute(dto);

            expect(result.invoiceNumber).toBe('16');
            expect(numberGuard.writeDealNumber).not.toHaveBeenCalled();
            expect(numberGuard.writeNextPeriodNumber.mock.calls).toEqual(
                serviceSmartId ? [[dto.domain, serviceSmartId, '16']] : [],
            );
        },
    );

    it('сборка упала: новый номер в поле сделки не пишется', async () => {
        const ctx = await setup();
        const { useCase, numberGuard, build } = ctx;
        numberGuard.decide.mockResolvedValueOnce({
            number: '16',
            renumbered: true,
            previousNumber: '15',
            warning: null,
        });
        build.mockRejectedValueOnce(new Error('сборка'));

        await expect(useCase.execute(withInvoice(ctx))).rejects.toThrow(
            'сборка',
        );

        expect(numberGuard.writeDealNumber).not.toHaveBeenCalled();
    });

    it('запись файлов в сделку упала: новый номер в поле сделки не пишется', async () => {
        const ctx = await setup();
        const { useCase, numberGuard, saveDocuments } = ctx;
        numberGuard.decide.mockResolvedValueOnce({
            number: '16',
            renumbered: true,
            previousNumber: '15',
            warning: null,
        });
        saveDocuments.mockRejectedValueOnce(new Error('Диск'));

        await expect(useCase.execute(withInvoice(ctx))).rejects.toThrow('Диск');

        expect(numberGuard.writeDealNumber).not.toHaveBeenCalled();
    });

    it('номер сторож оставил: в поле сделки ничего не пишется', async () => {
        const ctx = await setup();

        await ctx.useCase.execute(withInvoice(ctx));

        expect(ctx.numberGuard.writeDealNumber).not.toHaveBeenCalled();
    });
});

describe('OfferWordMultiGenerateUseCase: журнал счетов', () => {
    it('multi_contract: у каждого счёта свой вариант, id файла с Диска по порядку', async () => {
        const { useCase, received, build, saveDocuments, emit } = await setup();
        const invoices = [invoiceOf('15', 11), invoiceOf('14', 22)];
        build.mockResolvedValueOnce({ ...buildResult, invoices });
        saveDocuments.mockResolvedValueOnce(
            savedWith(invoices, [700, 701, 702]),
        );
        received.variants = [
            { variantSmartId: 11 },
            { variantSmartId: 22 },
        ] as never;

        await useCase.execute(received);

        const event = issuedEventOf(emit);
        expect(event?.variantSmartId).toBeNull();
        expect(
            event?.invoices.map(({ number, variantSmartId, diskFileId }) => ({
                number,
                variantSmartId,
                diskFileId,
            })),
        ).toEqual([
            { number: '15', variantSmartId: 11, diskFileId: 701 },
            { number: '14', variantSmartId: 22, diskFileId: 702 },
        ]);
    });

    it('single_contract: один счёт на несколько вариантов — варианта у счёта нет', async () => {
        const { useCase, received, build, saveDocuments, emit } = await setup();
        const invoices = [invoiceOf('15')];
        build.mockResolvedValueOnce({ ...buildResult, invoices });
        saveDocuments.mockResolvedValueOnce(savedWith(invoices, [700, 701]));
        received.variants = [
            { variantSmartId: 11 },
            { variantSmartId: 22 },
        ] as never;

        await useCase.execute(received);

        expect(
            issuedEventOf(emit)?.invoices[0].variantSmartId ?? null,
        ).toBeNull();
    });

    it('Диск не вернул id файла — diskFileId null', async () => {
        const { useCase, received, build, saveDocuments, emit } = await setup();
        const invoices = [invoiceOf('15', 11)];
        build.mockResolvedValueOnce({ ...buildResult, invoices });
        saveDocuments.mockResolvedValueOnce(savedWith(invoices, [null, null]));

        await useCase.execute(received);

        expect(issuedEventOf(emit)?.invoices[0].diskFileId).toBeNull();
    });
});
