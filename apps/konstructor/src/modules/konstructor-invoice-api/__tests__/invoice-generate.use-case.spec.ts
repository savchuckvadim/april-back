// use-case берёт сервис журнала, а тот тянет конвертеры из бареля @lib/shared
import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { ConflictException, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { RedisService } from '@lib/core/redis/redis.service';
import { createInMemoryRedis } from '@lib/core/redis/testing/in-memory-redis';
import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import { SupplyPayloadEnricherService } from '@app/konstructor/document-generate/supply/supply-payload-enricher.service';
import { ComplectVariantOfferStageService } from '@app/konstructor/modules/complect-variant-lifecycle/services/complect-variant-offer-stage.service';
import { InvoiceIssuedPublisherService } from '@app/konstructor/modules/invoice-issue';
import {
    ALLOCATED_NUMBER_SOURCE,
    InvoiceNumberGuardService,
    type AllocatedInvoiceNumber,
} from '@app/konstructor/modules/invoice-number-guard';
import { makeNumberGuardMock } from '@app/konstructor/modules/invoice-number-guard/__tests__/fixtures/number-guard.mock';
import { InvoiceTemplateService } from '@app/konstructor/modules/invoice-template';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    KonstructorInvoiceService,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import { SalesDocumentFlowService } from '@app/konstructor/modules/sales-document-flow/services/sales-document-flow.service';
import type { IPreparedDocument } from '@app/konstructor/offer-word/interface/document.interface';
import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';
import { BitrixDocumentSaveFlowService } from '@app/konstructor/offer-word/services/bitrix/bitrix-document-save-flow.service';
import { OfferBxTimelineService } from '@app/konstructor/offer-word/services/bitrix/offer-bx-timeline.service';
import { InvoiceDocumentsBuildService } from '@app/konstructor/offer-word/services/invoice-word-core/invoice-documents-build.service';
import { InvoicePdfBuildService } from '@app/konstructor/offer-pdf/invoice/services/invoice-pdf-build.service';
import type { KonstructorInvoiceGenerateDto } from '../dto/invoice-generate.dto';
import { InvoiceDealSaveService } from '../services/invoice-deal-save.service';
import { InvoiceGenerateBuildService } from '../services/invoice-generate-build.service';
import { InvoiceOperationService } from '../services/invoice-operation.service';
import { KonstructorInvoiceGenerateUseCase } from '../use-cases/invoice-generate.use-case';

// сборщики счетов тянут react-pdf и шаблоны Word: здесь они подменены
jest.mock(
    '@app/konstructor/offer-pdf/invoice/services/invoice-pdf-build.service',
    () => ({ InvoicePdfBuildService: class InvoicePdfBuildService {} }),
);
jest.mock(
    '@app/konstructor/offer-word/services/invoice-word-core/invoice-documents-build.service',
    () => ({
        InvoiceDocumentsBuildService: class InvoiceDocumentsBuildService {},
    }),
);

const DOMAIN = 'april-garant.bitrix24.ru';
const OPERATION_ID = '0b8a5c3e-6f1d-4c7e-9a52-1d2f3a4b5c6d';

/** Параметры сборки, которые смотрят тесты: у PDF и Word они разные. */
type BuildOptions = {
    withStamps?: boolean;
    isPdf?: boolean;
    year: string;
    template?: unknown;
};

const set = (sum: number) => ({
    rows: [],
    total: [{ price: { sum, current: sum, quantity: 1 } }],
});

const makeDto = (
    patch: Record<string, unknown> = {},
): KonstructorInvoiceGenerateDto =>
    ({
        domain: DOMAIN,
        operationId: OPERATION_ID,
        dealId: 105819,
        companyId: 4021,
        requesterUserId: '447',
        providerId: 15,
        supply: { name: 'Интернет' },
        recipient: { inn: '7707083893' },
        manager: {},
        complect: [],
        sets: { general: [set(45000)], alternative: [] },
        invoice: {
            needGeneralInvoice: true,
            needManyInvoices: false,
            invoiceNumber: '112-551',
        },
        ...patch,
    }) as unknown as KonstructorInvoiceGenerateDto;

const invoiceDoc = (
    patch: Partial<IPreparedDocument> = {},
    metaPatch: Partial<NonNullable<IPreparedDocument['invoice']>> = {},
): IPreparedDocument => ({
    link: 'https://app.test/files/invoice-1.pdf',
    name: 'Счёт Гарант-Юрист',
    type: 'invoice',
    diskName: 'Счёт_112-551',
    absolutePath: '/storage/invoice-1.pdf',
    invoice: {
        number: '112-551',
        setKind: 'general',
        setIndex: 0,
        sum: 45000,
        rows: [{ name: 'Гарант', quantity: 1, sum: 45000 }],
        complectCode: null,
        complectTitle: null,
        contractType: null,
        supplyTitle: null,
        clientInn: null,
        clientName: null,
        clientType: null,
        ...metaPatch,
    },
    ...patch,
});

const journalRow = (patch: Partial<IssuedInvoice> = {}): IssuedInvoice =>
    ({
        id: 'row-new',
        portalId: 1,
        domain: DOMAIN,
        dealId: 105819,
        number: '112-551',
        setKind: INVOICE_SET_KIND.general,
        setIndex: 0,
        status: INVOICE_STATUS.issued,
        ...patch,
    }) as IssuedInvoice;

const PROVIDER = {
    id: '15',
    rq: { id: 7, fullname: 'ООО Гарант', name: 'Гарант', inn: '2629006843' },
};

interface SetupOptions {
    documents?: IPreparedDocument[];
    notBuiltReason?: string;
    decision?: Parameters<typeof makeNumberGuardMock>[0];
    journalEnabled?: boolean;
    portalId?: number | null;
    /** Сохранение в сделку целиком упало (портал недоступен). */
    saveFails?: boolean;
    /** Диск не принял файл: поток сохранения вернул серверные ссылки. */
    diskDown?: boolean;
    allocated?: AllocatedInvoiceNumber | null;
    variantOwned?: boolean;
    enrich?: (payload: object) => object;
    redisBroken?: boolean;
    sendFails?: boolean;
}

const setup = async (options: SetupOptions = {}) => {
    const documents = options.documents ?? [invoiceDoc()];
    const built = {
        documents: options.notBuiltReason ? [] : documents,
        notBuiltReason: options.notBuiltReason,
    };
    const pdfBuild = jest
        .fn<Promise<typeof built>, [InvoiceBuildRequest, BuildOptions]>()
        .mockResolvedValue(built);
    const wordBuild = jest
        .fn<Promise<typeof built>, [InvoiceBuildRequest, BuildOptions]>()
        .mockResolvedValue(built);
    const wordTemplate = { id: 'auto-tpl', portal_id: 1n };
    const wordPlan = jest
        .fn<Promise<unknown[]>, [InvoiceBuildRequest, number, unknown]>()
        .mockResolvedValue([]);
    const wordResolve = jest.fn().mockResolvedValue(wordTemplate);
    const saveDocuments = options.saveFails
        ? jest.fn().mockRejectedValue(new Error('Портал недоступен'))
        : jest.fn((data: { documents: IPreparedDocument[] }) =>
              Promise.resolve({
                  portalFolderId: 1,
                  documents: data.documents.map(document => ({
                      ...document,
                      // Диск лежит: поток возвращает ссылки на наш сервер
                      link: options.diskDown
                          ? document.link
                          : 'https://b24.test/disk/1',
                  })),
                  files: [],
                  diskFileIds: data.documents.map(() =>
                      options.diskDown ? null : 9001,
                  ),
              }),
          );
    const sendDocumentToBitrix = options.sendFails
        ? jest.fn().mockRejectedValue(new Error('timeline'))
        : jest.fn().mockResolvedValue(undefined);
    const publish = jest.fn().mockResolvedValue(true);
    const markInvoice = jest.fn().mockResolvedValue(undefined);
    const belongsToDeal = jest
        .fn()
        .mockResolvedValue(options.variantOwned ?? true);
    const journal = {
        isEnabled: jest.fn().mockResolvedValue(options.journalEnabled ?? true),
        findPortalId: jest
            .fn()
            .mockResolvedValue(
                options.portalId === undefined ? 1 : options.portalId,
            ),
        refsOf: jest.fn(
            (
                portalId: number,
                rq: { id: number; fullname: string; inn: string },
            ) => ({
                portalId,
                providerRqId: rq.id,
                providerName: rq.fullname,
                providerInn: rq.inn,
            }),
        ),
        registerIssuedWithRefs: jest.fn(
            (
                event: {
                    variantSmartId?: number | null;
                    invoices: Array<{ number: string }>;
                },
                // eslint-disable-next-line @typescript-eslint/no-unused-vars -- второй аргумент читают тесты через mock.calls
                _refs?: unknown,
            ) =>
                Promise.resolve(
                    event.invoices.map(invoice =>
                        journalRow({ number: invoice.number }),
                    ),
                ),
        ),
        findByDeal: jest.fn().mockResolvedValue([]),
        cancel: jest.fn().mockResolvedValue(undefined),
    };
    const guard = makeNumberGuardMock(options.decision);
    guard.allocate.mockResolvedValue(
        options.allocated === undefined ? null : options.allocated,
    );
    const innerFindById = jest.fn();
    const memory = createInMemoryRedis();
    if (options.redisBroken) {
        const broken = () => Promise.reject(new Error('Redis лежит'));
        memory.redis.getClient = (() => ({
            get: broken,
            set: broken,
            del: broken,
        })) as unknown as RedisService['getClient'];
    }
    const enrichPayload = jest.fn((payload: object) =>
        Promise.resolve(options.enrich ? options.enrich(payload) : payload),
    );

    const moduleRef = await Test.createTestingModule({
        providers: [
            KonstructorInvoiceGenerateUseCase,
            InvoiceGenerateBuildService,
            InvoiceDealSaveService,
            InvoiceIssuedPublisherService,
            InvoiceOperationService,
            { provide: RedisService, useValue: memory.redis },
            {
                provide: SupplyPayloadEnricherService,
                useValue: { enrichPayload },
            },
            { provide: InvoicePdfBuildService, useValue: { build: pdfBuild } },
            {
                provide: InvoiceDocumentsBuildService,
                useValue: {
                    build: wordBuild,
                    plan: wordPlan,
                    resolveTemplate: wordResolve,
                },
            },
            { provide: InvoiceTemplateService, useValue: { innerFindById } },
            { provide: InvoiceNumberGuardService, useValue: guard },
            {
                provide: ProviderService,
                useValue: {
                    findByDomain: jest.fn().mockResolvedValue([PROVIDER]),
                },
            },
            {
                provide: BitrixDocumentSaveFlowService,
                useValue: { saveDocuments },
            },
            {
                provide: OfferBxTimelineService,
                useValue: { sendDocumentToBitrix },
            },
            { provide: SalesDocumentFlowService, useValue: { publish } },
            { provide: KonstructorInvoiceService, useValue: journal },
            {
                provide: ComplectVariantOfferStageService,
                useValue: { markInvoice, belongsToDeal },
            },
        ],
    }).compile();

    return {
        useCase: moduleRef.get(KonstructorInvoiceGenerateUseCase),
        pdfBuild,
        wordBuild,
        wordPlan,
        wordResolve,
        wordTemplate,
        saveDocuments,
        sendDocumentToBitrix,
        publish,
        markInvoice,
        belongsToDeal,
        journal,
        guard,
        innerFindById,
        memory,
        enrichPayload,
    };
};

describe('KonstructorInvoiceGenerateUseCase', () => {
    it('pdf по умолчанию: сборка, Диск, таймлайн, журнал, id строки в ответе', async () => {
        const ctx = await setup();

        const result = await ctx.useCase.execute(makeDto(), '447');

        expect(ctx.pdfBuild).toHaveBeenCalledTimes(1);
        expect(ctx.wordBuild).not.toHaveBeenCalled();
        expect(ctx.pdfBuild.mock.calls[0][1]).toEqual(
            expect.objectContaining({ withStamps: false }),
        );
        expect(ctx.saveDocuments).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                companyId: '4021',
                dealId: '105819',
                userId: 447,
                onlyBitrixSave: false,
            }),
        );
        expect(ctx.sendDocumentToBitrix).toHaveBeenCalledTimes(1);
        expect(result).toEqual({
            invoiceNumber: '112-551',
            savedToDeal: true,
            warnings: [],
            invoices: [
                {
                    id: 'row-new',
                    number: '112-551',
                    setKind: 'general',
                    setIndex: 0,
                    name: 'Счёт Гарант-Юрист',
                    link: 'https://app.test/files/invoice-1.pdf',
                    bitrixLink: 'https://b24.test/disk/1',
                    sum: 45000,
                },
            ],
            durationMs: expect.any(Number) as number,
        });
    });

    it('withStamps передаётся в сборку PDF', async () => {
        const ctx = await setup();

        await ctx.useCase.execute(makeDto({ withStamps: true }), '447');

        expect(ctx.pdfBuild.mock.calls[0][1]).toEqual(
            expect.objectContaining({ withStamps: true }),
        );
    });

    describe('наборы для сравнения по выбору', () => {
        it('индекс вне присланных наборов: 400, ничего не собрано', async () => {
            const ctx = await setup();
            const run = ctx.useCase.execute(
                makeDto({
                    sets: { general: [set(45000)], alternative: [set(7000)] },
                    invoice: {
                        needGeneralInvoice: true,
                        needManyInvoices: true,
                    },
                    alternativeIndexes: [3],
                }),
                '447',
            );
            await expect(run).rejects.toBeInstanceOf(UserInputException);
            await expect(run).rejects.toThrow(
                'Набор для сравнения № 4 не найден в запросе',
            );
        });
    });

    describe('word и шаблон', () => {
        it('шаблон подбирается один раз: в план и в сборку идёт один и тот же', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto({ format: 'word' }), '447');

            expect(ctx.wordResolve).toHaveBeenCalledTimes(1);
            expect(ctx.wordPlan).toHaveBeenCalledTimes(1);
            expect(ctx.wordPlan.mock.calls[0][2]).toBe(ctx.wordTemplate);
            expect(ctx.wordBuild).toHaveBeenCalledTimes(1);
            expect(ctx.pdfBuild).not.toHaveBeenCalled();
            expect(ctx.wordBuild.mock.calls[0][1]).toEqual(
                expect.objectContaining({
                    isPdf: false,
                    template: ctx.wordTemplate,
                }),
            );
        });

        it('явный шаблон портала: берётся по id, подбор не запускается', async () => {
            const ctx = await setup();
            const own = { id: '17', portal_id: 1n };
            ctx.innerFindById.mockResolvedValue(own);

            await ctx.useCase.execute(
                makeDto({ format: 'word', invoiceTemplateId: '17' }),
                '447',
            );

            expect(ctx.wordResolve).not.toHaveBeenCalled();
            expect(ctx.wordBuild.mock.calls[0][0]).toEqual(
                expect.objectContaining({
                    invoiceTemplateId: '17',
                    userId: 447,
                }),
            );
            expect(ctx.wordBuild.mock.calls[0][1].template).toBe(own);
        });

        it('явный общий шаблон (без портала): допускается, как при подборе', async () => {
            const ctx = await setup();
            const common = { id: '5', portal_id: null };
            ctx.innerFindById.mockResolvedValue(common);

            await ctx.useCase.execute(
                makeDto({ format: 'word', invoiceTemplateId: '5' }),
                '447',
            );

            expect(ctx.wordResolve).not.toHaveBeenCalled();
            expect(ctx.wordBuild.mock.calls[0][1].template).toBe(common);
        });

        it('чужой шаблон: 400 «Шаблон счёта не найден», ничего не собрано', async () => {
            const ctx = await setup();
            ctx.innerFindById.mockResolvedValue({ id: '17', portal_id: 2n });

            const run = ctx.useCase.execute(
                makeDto({ format: 'word', invoiceTemplateId: '17' }),
                '447',
            );

            await expect(run).rejects.toBeInstanceOf(UserInputException);
            await expect(run).rejects.toThrow('Шаблон счёта не найден');
            expect(ctx.wordBuild).not.toHaveBeenCalled();
            expect(ctx.saveDocuments).not.toHaveBeenCalled();
        });

        it('несуществующий шаблон: 400 вместо 404', async () => {
            const ctx = await setup();
            ctx.innerFindById.mockRejectedValue(new NotFoundException('нет'));

            await expect(
                ctx.useCase.execute(
                    makeDto({ format: 'word', invoiceTemplateId: '999' }),
                    '447',
                ),
            ).rejects.toBeInstanceOf(UserInputException);
        });
    });

    describe('проверки принадлежности порталу', () => {
        it('чужой поставщик: 400 «Поставщик не найден на портале»', async () => {
            const ctx = await setup();

            const run = ctx.useCase.execute(makeDto({ providerId: 99 }), '447');

            await expect(run).rejects.toBeInstanceOf(UserInputException);
            await expect(run).rejects.toThrow('Поставщик не найден на портале');
            expect(ctx.pdfBuild).not.toHaveBeenCalled();
            expect(ctx.saveDocuments).not.toHaveBeenCalled();
        });

        it('вариант чужой сделки: не используется ни в журнале, ни в стадии, есть предупреждение', async () => {
            const ctx = await setup({ variantOwned: false });

            const result = await ctx.useCase.execute(
                makeDto({ variantSmartId: 5231 }),
                '447',
            );

            expect(ctx.belongsToDeal).toHaveBeenCalledWith(
                DOMAIN,
                105819,
                5231,
            );
            expect(ctx.markInvoice).not.toHaveBeenCalled();
            const [event] = ctx.journal.registerIssuedWithRefs.mock.calls[0];
            expect(event.variantSmartId).toBeNull();
            expect(ctx.pdfBuild.mock.calls[0][0].variantSmartId).toBeNull();
            expect(result.warnings).toEqual([
                'Вариант комплекта не относится к этой сделке или не найден: он не использован',
            ]);
        });
    });

    describe('номер', () => {
        it('занятый номер: новый номер в сборке, ответе и предупреждении; в поле сделки после сборки', async () => {
            const ctx = await setup({
                decision: {
                    number: '112-552',
                    renumbered: true,
                    previousNumber: '112-551',
                    warning: 'Номер 112-551 занят, взят 112-552',
                },
            });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(ctx.pdfBuild.mock.calls[0][0].invoice.invoiceNumber).toBe(
                '112-552',
            );
            expect(result.invoiceNumber).toBe('112-552');
            expect(result.warnings).toEqual([
                'Номер 112-551 занят, взят 112-552',
            ]);
            const [request] = ctx.guard.decide.mock.calls[0];
            expect(request).toEqual(
                expect.objectContaining({
                    dealId: 105819,
                    providerId: 15,
                    baseNumber: '112-551',
                    // журнал и реквизиты прочитаны один раз и переданы сторожу
                    journal: {
                        enabled: true,
                        refs: expect.objectContaining({
                            providerRqId: 7,
                        }) as unknown,
                    },
                }),
            );
            expect(request.planned.map(item => item.meta.number)).toEqual([
                '112-551',
            ]);
            expect(ctx.guard.writeDealNumber).toHaveBeenCalledWith(
                DOMAIN,
                105819,
                '112-552',
            );
        });

        it('следующий период отдела сервиса: новый номер в ответе, сделка не тронута', async () => {
            const ctx = await setup({
                decision: {
                    number: '112-552',
                    renumbered: true,
                    previousNumber: '112-551',
                    warning: null,
                },
            });

            const result = await ctx.useCase.execute(
                makeDto({ isNextPeriod: true }),
                '447',
            );

            expect(result.invoiceNumber).toBe('112-552');
            expect(result.warnings).toEqual([]);
            expect(ctx.guard.writeDealNumber).not.toHaveBeenCalled();
        });

        it('сборка упала: номер в поле сделки не пишется', async () => {
            const ctx = await setup({
                notBuiltReason: 'нет шаблона',
                decision: {
                    number: '112-552',
                    renumbered: true,
                    previousNumber: '112-551',
                    warning: null,
                },
            });

            await expect(
                ctx.useCase.execute(makeDto(), '447'),
            ).rejects.toBeInstanceOf(UserInputException);

            expect(ctx.guard.decide).toHaveBeenCalledTimes(1);
            expect(ctx.guard.writeDealNumber).not.toHaveBeenCalled();
        });

        it('номер не изменился: поле сделки не трогается', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto(), '447');

            expect(ctx.guard.writeDealNumber).not.toHaveBeenCalled();
        });

        it('запись номера в сделку не удалась: предупреждение, счёт выдан', async () => {
            const ctx = await setup({
                decision: {
                    number: '112-552',
                    renumbered: true,
                    previousNumber: '112-551',
                    warning: null,
                },
            });
            ctx.guard.writeDealNumber.mockResolvedValue({
                written: false,
                reason: 'поля нет на портале',
            });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(result.warnings).toEqual([
                'Номер № 112-552 не записан в поле сделки: поля нет на портале',
            ]);
            expect(result.invoices).toHaveLength(1);
        });

        it('word: план счетов берётся у сборщика Word', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto({ format: 'word' }), '447');

            expect(ctx.wordPlan).toHaveBeenCalledTimes(1);
        });

        describe('пустой номер', () => {
            const emptyNumber = {
                invoice: {
                    needGeneralInvoice: true,
                    needManyInvoices: false,
                    invoiceNumber: '',
                },
            };

            it('журнал включён, нумератор есть: номер берётся у нумератора и пишется в сделку', async () => {
                const ctx = await setup({
                    allocated: {
                        number: '9-3',
                        source: ALLOCATED_NUMBER_SOURCE.counter,
                    },
                });

                const result = await ctx.useCase.execute(
                    makeDto(emptyNumber),
                    '447',
                );

                expect(ctx.guard.allocate).toHaveBeenCalledWith(
                    expect.objectContaining({ providerRqId: 7 }),
                    expect.objectContaining({
                        domain: DOMAIN,
                        dealId: 105819,
                        planned: [expect.objectContaining({ position: 0 })],
                    }),
                );
                expect(ctx.guard.decide).not.toHaveBeenCalled();
                expect(
                    ctx.pdfBuild.mock.calls[0][0].invoice.invoiceNumber,
                ).toBe('9-3');
                expect(result.invoiceNumber).toBe('9-3');
                expect(result.warnings).toEqual([
                    'Номер счёта не указан: взят следующий номер нумератора № 9-3',
                ]);
                expect(ctx.guard.writeDealNumber).toHaveBeenCalledWith(
                    DOMAIN,
                    105819,
                    '9-3',
                );
            });

            it('журнал включён, нумератора нет: запасной номер, счёт выдан без ошибки', async () => {
                const ctx = await setup({
                    allocated: {
                        number: '71223-5523',
                        source: ALLOCATED_NUMBER_SOURCE.fallback,
                    },
                });

                const result = await ctx.useCase.execute(
                    makeDto(emptyNumber),
                    '447',
                );

                expect(
                    ctx.pdfBuild.mock.calls[0][0].invoice.invoiceNumber,
                ).toBe('71223-5523');
                expect(result.invoiceNumber).toBe('71223-5523');
                expect(result.warnings).toEqual([
                    'Номер счёта не указан, нумератор счетов у поставщика не настроен: выдан запасной номер № 71223-5523',
                ]);
                expect(ctx.saveDocuments).toHaveBeenCalledTimes(1);
                expect(ctx.guard.writeDealNumber).toHaveBeenCalledWith(
                    DOMAIN,
                    105819,
                    '71223-5523',
                );
            });

            it('свободного номера сторож не подобрал: 400, ничего не собрано', async () => {
                const ctx = await setup({ allocated: null });

                const run = ctx.useCase.execute(makeDto(emptyNumber), '447');

                await expect(run).rejects.toBeInstanceOf(UserInputException);
                await expect(run).rejects.toThrow(
                    'Не удалось подобрать свободный номер счёта: укажите номер счёта',
                );
                expect(ctx.pdfBuild).not.toHaveBeenCalled();
                expect(ctx.saveDocuments).not.toHaveBeenCalled();
                expect(ctx.guard.writeDealNumber).not.toHaveBeenCalled();
            });

            it('портала нет в базе: реквизитов нет, понятная ошибка без обращения к сторожу', async () => {
                const ctx = await setup({ portalId: null });

                const run = ctx.useCase.execute(makeDto(emptyNumber), '447');

                await expect(run).rejects.toThrow(
                    'Не найдены реквизиты поставщика: укажите номер счёта',
                );
                expect(ctx.guard.allocate).not.toHaveBeenCalled();
                expect(ctx.pdfBuild).not.toHaveBeenCalled();
            });

            it('журнал выключен: как у КП, счёт без номера и предупреждение', async () => {
                const ctx = await setup({ journalEnabled: false });

                const result = await ctx.useCase.execute(
                    makeDto(emptyNumber),
                    '447',
                );

                expect(ctx.guard.allocate).not.toHaveBeenCalled();
                expect(result.invoiceNumber).toBe('');
                expect(result.warnings).toEqual(['Счёт выдан без номера']);
                expect(ctx.guard.writeDealNumber).not.toHaveBeenCalled();
            });
        });
    });

    describe('журнал', () => {
        it('выключен: счёт выдан, id равен null, предупреждений нет', async () => {
            const ctx = await setup({ journalEnabled: false });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(result.invoices[0].id).toBeNull();
            expect(result.warnings).toEqual([]);
            expect(ctx.journal.registerIssuedWithRefs).not.toHaveBeenCalled();
            expect(ctx.saveDocuments).toHaveBeenCalledTimes(1);
        });

        it('признак журнала, портал и поставщик читаются один раз на запрос', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(
                makeDto({
                    cancelInvoiceIds: ['2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10'],
                }),
                '447',
            );

            expect(ctx.journal.isEnabled).toHaveBeenCalledTimes(1);
            expect(ctx.journal.findPortalId).toHaveBeenCalledTimes(1);
            expect(ctx.journal.refsOf).toHaveBeenCalledTimes(1);
        });

        it('вариант сделки, id файла Диска и автор идут в журнал, варианту ставится стадия', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto({ variantSmartId: 5231 }), '447');

            const [event, refs] =
                ctx.journal.registerIssuedWithRefs.mock.calls[0];
            expect(refs).toEqual(
                expect.objectContaining({ portalId: 1, providerRqId: 7 }),
            );
            expect(event).toEqual(
                expect.objectContaining({
                    domain: DOMAIN,
                    dealId: 105819,
                    userId: 447,
                    providerId: 15,
                    variantSmartId: 5231,
                }),
            );
            expect(event.invoices[0]).toEqual(
                expect.objectContaining({
                    number: '112-551',
                    diskFileId: 9001,
                    fileUrl: 'https://b24.test/disk/1',
                }),
            );
            expect(ctx.markInvoice).toHaveBeenCalledWith(DOMAIN, [
                { variantSmartId: 5231 },
            ]);
        });

        it('менеджер из подписи (ответственный сделки) идёт в журнал рядом с автором из сессии', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto({ managerUserId: 501 }), '447');

            const [event] = ctx.journal.registerIssuedWithRefs.mock.calls[0];
            expect(event).toEqual(
                expect.objectContaining({ userId: 447, managerUserId: 501 }),
            );
        });

        it('старый фронт без managerUserId: менеджер в журнале не задан', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto(), '447');

            const [event] = ctx.journal.registerIssuedWithRefs.mock.calls[0];
            expect(event).toEqual(
                expect.objectContaining({ userId: 447, managerUserId: null }),
            );
        });

        it('без variantSmartId стадия не ставится, вариант не проверяется', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto(), '447');

            expect(ctx.markInvoice).not.toHaveBeenCalled();
            expect(ctx.belongsToDeal).not.toHaveBeenCalled();
        });

        it('сбой записи: предупреждение с причиной, id null', async () => {
            const ctx = await setup();
            ctx.journal.registerIssuedWithRefs.mockResolvedValue([]);

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(result.invoices[0].id).toBeNull();
            expect(result.warnings).toEqual([
                'Часть счетов не записана в журнал счетов: сбой записи',
            ]);
        });

        it('запись бросила исключение: предупреждение, остальные шаги идут', async () => {
            const ctx = await setup();
            ctx.journal.registerIssuedWithRefs.mockRejectedValue(
                new Error('БД'),
            );

            const result = await ctx.useCase.execute(
                makeDto({ salesFlow: true, variantSmartId: 5231 }),
                '447',
            );

            expect(result.warnings).toEqual([
                'Счета не записаны в журнал счетов: сбой записи',
            ]);
            expect(ctx.publish).toHaveBeenCalledTimes(1);
            expect(ctx.markInvoice).toHaveBeenCalledTimes(1);
        });

        it('портала нет в базе: нет реквизитов поставщика, предупреждение с причиной', async () => {
            const ctx = await setup({ portalId: null });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(ctx.journal.registerIssuedWithRefs).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                'Счета не записаны в журнал: не найдены реквизиты поставщика',
            ]);
        });

        it('счёт без номера: в журнал не пишется, причина в предупреждении', async () => {
            const ctx = await setup({
                documents: [invoiceDoc({}, { number: '' })],
            });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(ctx.journal.registerIssuedWithRefs).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                'Счёт без номера не записан в журнал: оплата опознаёт счёт по номеру',
            ]);
        });
    });

    describe('cancelInvoiceIds', () => {
        const OLD = '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10';
        const old = (patch: Partial<IssuedInvoice> = {}) =>
            journalRow({ id: OLD, number: '112-500', ...patch });
        const inDeal = (...invoices: IssuedInvoice[]) =>
            invoices.map(invoice => ({ invoice, actions: {} }));

        it('успех: счёт аннулирован от имени пользователя сессии, счета сделки читаются одним запросом', async () => {
            const ctx = await setup();
            ctx.journal.findByDeal.mockResolvedValue(inDeal(old()));

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(ctx.journal.findByDeal).toHaveBeenCalledTimes(1);
            expect(ctx.journal.findByDeal).toHaveBeenCalledWith(1, 105819);
            expect(ctx.journal.cancel).toHaveBeenCalledWith(OLD, 447);
            expect(result.warnings).toEqual([]);
        });

        it('аннулируемый счёт со ссылкой на оплату: предупреждение, что ссылка работает', async () => {
            const ctx = await setup();
            ctx.journal.findByDeal.mockResolvedValue(inDeal(old()));
            (ctx.journal as Record<string, unknown>).payLinkedIds = jest
                .fn()
                .mockResolvedValue(new Set([OLD]));

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(ctx.journal.cancel).toHaveBeenCalledWith(OLD, 447);
            expect(result.warnings).toEqual([
                'По счёту № 112-500 выдана ссылка на оплату, она продолжает работать: предупредите клиента.',
            ]);
        });

        it('новый счёт записан в журнал не целиком: прежние не аннулируются', async () => {
            const ctx = await setup({
                documents: [
                    invoiceDoc(),
                    invoiceDoc({}, { number: '112-550', setIndex: 1 }),
                ],
            });
            ctx.journal.findByDeal.mockResolvedValue(inDeal(old()));
            ctx.journal.registerIssuedWithRefs.mockResolvedValue([
                journalRow(),
            ]);

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(ctx.journal.cancel).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                'Часть счетов не записана в журнал счетов: сбой записи',
                'Прежние счета не аннулированы: новый счёт не записан в журнал',
            ]);
        });

        it('запись в журнал упала: прежние не аннулируются', async () => {
            const ctx = await setup();
            ctx.journal.registerIssuedWithRefs.mockResolvedValue([]);

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(ctx.journal.cancel).not.toHaveBeenCalled();
            expect(result.warnings).toContain(
                'Прежние счета не аннулированы: новый счёт не записан в журнал',
            );
        });

        it('отказ (оплачен): предупреждение, новый счёт выдан', async () => {
            const ctx = await setup();
            ctx.journal.findByDeal.mockResolvedValue(inDeal(old()));
            ctx.journal.cancel.mockRejectedValue(
                new ConflictException('Счёт оплачен'),
            );

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(result.warnings).toEqual([
                'Счёт № 112-500 не аннулирован: Счёт оплачен',
            ]);
            expect(result.invoices).toHaveLength(1);
        });

        it('счёт не из этой сделки: предупреждение, аннулирования нет', async () => {
            const ctx = await setup();
            ctx.journal.findByDeal.mockResolvedValue(inDeal());

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(ctx.journal.cancel).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                `Счёт ${OLD} не аннулирован: он не найден в сделке`,
            ]);
        });

        it('только что выданный счёт аннулировать нельзя', async () => {
            const ctx = await setup();

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: ['row-new'] }),
                '447',
            );

            expect(ctx.journal.cancel).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                'Счёт row-new не аннулирован: это счёт, выданный сейчас',
            ]);
        });

        it('журнал выключен: предупреждение', async () => {
            const ctx = await setup({ journalEnabled: false });

            const result = await ctx.useCase.execute(
                makeDto({ cancelInvoiceIds: [OLD] }),
                '447',
            );

            expect(ctx.journal.cancel).not.toHaveBeenCalled();
            expect(result.warnings).toEqual([
                'Прежние счета не аннулированы: журнал счетов на портале выключен',
            ]);
        });
    });

    describe('счёт не собран', () => {
        it.each(['pdf', 'word'] as const)(
            '%s: 400 с причиной, в сделку ничего не пишется',
            async format => {
                const ctx = await setup({
                    notBuiltReason: 'для портала не найден шаблон счёта',
                });

                const run = ctx.useCase.execute(makeDto({ format }), '447');

                await expect(run).rejects.toBeInstanceOf(UserInputException);
                await expect(run).rejects.toThrow(
                    'Счёт не сформирован: для портала не найден шаблон счёта',
                );
                expect(ctx.saveDocuments).not.toHaveBeenCalled();
                expect(ctx.sendDocumentToBitrix).not.toHaveBeenCalled();
                expect(ctx.publish).not.toHaveBeenCalled();
                expect(
                    ctx.journal.registerIssuedWithRefs,
                ).not.toHaveBeenCalled();
            },
        );

        it('нет сессии: 400, даже если в теле есть requesterUserId', async () => {
            const ctx = await setup();

            await expect(
                ctx.useCase.execute(
                    makeDto({ requesterUserId: '447' }),
                    undefined,
                ),
            ).rejects.toBeInstanceOf(UserInputException);
            expect(ctx.pdfBuild).not.toHaveBeenCalled();
        });
    });

    describe('Диск и запись в сделку', () => {
        it('Диск недоступен: поток сохранения отдаёт ссылки на сервер, savedToDeal false, журнал пишется со ссылкой сервера', async () => {
            const ctx = await setup({ diskDown: true });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(result.savedToDeal).toBe(false);
            expect(result.invoices[0].bitrixLink).toBeNull();
            expect(result.invoices[0].link).toBe(
                'https://app.test/files/invoice-1.pdf',
            );
            expect(result.warnings).toEqual([
                'На Диск Битрикса загрузились 0 из 1 файлов: в сделку ушли ссылки на сервер',
            ]);
            const [event] = ctx.journal.registerIssuedWithRefs.mock.calls[0];
            expect(event.invoices[0]).toEqual(
                expect.objectContaining({
                    fileUrl: 'https://app.test/files/invoice-1.pdf',
                    diskFileId: null,
                }),
            );
        });

        it('запись в сделку упала совсем: счёт отдан со ссылкой на сервер, шаги после записи не идут, markInvoice не вызывается', async () => {
            const ctx = await setup({
                saveFails: true,
                decision: {
                    number: '112-552',
                    renumbered: true,
                    previousNumber: '112-551',
                    warning: null,
                },
            });

            const result = await ctx.useCase.execute(
                makeDto({
                    salesFlow: true,
                    variantSmartId: 5231,
                    cancelInvoiceIds: ['2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10'],
                }),
                '447',
            );

            expect(result.savedToDeal).toBe(false);
            expect(result.invoices[0].id).toBeNull();
            expect(result.invoices[0].bitrixLink).toBeNull();
            expect(result.warnings).toEqual([
                'Не удалось прикрепить файл к сделке: Портал недоступен',
                'Прежние счета не аннулированы: новый счёт не записан в сделку',
            ]);
            expect(ctx.markInvoice).not.toHaveBeenCalled();
            expect(ctx.publish).not.toHaveBeenCalled();
            expect(ctx.journal.registerIssuedWithRefs).not.toHaveBeenCalled();
            expect(ctx.guard.writeDealNumber).not.toHaveBeenCalled();
            expect(ctx.journal.cancel).not.toHaveBeenCalled();
        });

        it('сбой комментария в таймлайн: счёт в сделке, предупреждение', async () => {
            const ctx = await setup({ sendFails: true });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(result.savedToDeal).toBe(true);
            expect(result.warnings).toEqual([
                'Комментарий в таймлайн сделки не записан: timeline',
            ]);
        });
    });

    describe('поток продаж', () => {
        it('salesFlow не передан: событие не ставится', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto(), '447');

            expect(ctx.publish).not.toHaveBeenCalled();
        });

        it('salesFlow true: вид «счёт», номер события равен operationId, сумма из итога набора', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(
                makeDto({ salesFlow: true, presentation: { dealId: 55 } }),
                '447',
            );

            expect(ctx.publish).toHaveBeenCalledWith(
                expect.objectContaining({
                    salesFlow: true,
                    eventId: OPERATION_ID,
                    domain: DOMAIN,
                    userId: 447,
                    companyId: 4021,
                    dealId: 105819,
                    kinds: ['invoice'],
                    presentation: { dealId: 55 },
                    sources: [
                        expect.objectContaining({
                            total: {
                                price: {
                                    sum: 45000,
                                    current: 45000,
                                    quantity: 1,
                                },
                            },
                        }),
                    ],
                }),
            );
        });

        it('источники строятся из обогащённого запроса', async () => {
            const ctx = await setup({
                enrich: payload => ({
                    ...payload,
                    supply: { name: 'Интернет (с бэка)' },
                }),
            });

            await ctx.useCase.execute(makeDto({ salesFlow: true }), '447');

            const [call] = ctx.publish.mock.calls[0] as [
                { sources: Array<{ supply: { name: string } }> },
            ];
            expect(call.sources[0].supply).toEqual({
                name: 'Интернет (с бэка)',
            });
            expect(ctx.enrichPayload).toHaveBeenCalledTimes(1);
        });

        it('выставлен один набор из двух: в событии сумма и строки только его', async () => {
            const ctx = await setup({
                documents: [
                    invoiceDoc(
                        {},
                        { number: '112-550', setIndex: 1, sum: 700 },
                    ),
                ],
            });

            await ctx.useCase.execute(
                makeDto({
                    salesFlow: true,
                    presentation: {},
                    sets: {
                        general: [set(45000), set(700)],
                        alternative: [],
                    },
                }),
                '447',
            );

            const [call] = ctx.publish.mock.calls[0] as [
                {
                    sources: Array<{
                        total: { price: { sum: number } };
                        sets: { general: unknown[] };
                    }>;
                },
            ];
            expect(call.sources).toHaveLength(1);
            expect(call.sources[0].total.price.sum).toBe(700);
            expect(call.sources[0].sets.general).toEqual([
                expect.objectContaining({
                    total: [{ price: { sum: 700, current: 700, quantity: 1 } }],
                }),
            ]);
        });

        it('выставлены только наборы для сравнения: сумма и строки берутся из них', async () => {
            const ctx = await setup({
                documents: [
                    invoiceDoc(
                        {},
                        { setKind: 'alternative', setIndex: 0, sum: 7000 },
                    ),
                ],
            });

            await ctx.useCase.execute(
                makeDto({
                    salesFlow: true,
                    presentation: {},
                    sets: { general: [set(45000)], alternative: [set(7000)] },
                    invoice: {
                        needGeneralInvoice: false,
                        needManyInvoices: true,
                        invoiceNumber: '112-551',
                    },
                }),
                '447',
            );

            const [call] = ctx.publish.mock.calls[0] as [
                { sources: Array<{ total: { price: { sum: number } } }> },
            ];
            expect(call.sources).toHaveLength(1);
            expect(call.sources[0].total.price.sum).toBe(7000);
        });

        it('сбой постановки в поток: предупреждение, журнал и стадия выполнены', async () => {
            const ctx = await setup();
            ctx.publish.mockRejectedValue(new Error('очередь'));

            const result = await ctx.useCase.execute(
                makeDto({ salesFlow: true, variantSmartId: 5231 }),
                '447',
            );

            expect(result.warnings).toEqual(['Счёт не передан в поток продаж']);
            expect(result.invoices[0].id).toBe('row-new');
            expect(ctx.markInvoice).toHaveBeenCalledTimes(1);
        });
    });

    describe('идемпотентность по operationId', () => {
        it('повтор после готовности: тот же ответ, новой выдачи нет', async () => {
            const ctx = await setup();

            const first = await ctx.useCase.execute(makeDto(), '447');
            const second = await ctx.useCase.execute(makeDto(), '447');

            expect(second).toEqual(first);
            expect(ctx.pdfBuild).toHaveBeenCalledTimes(1);
            expect(ctx.saveDocuments).toHaveBeenCalledTimes(1);
            expect(ctx.journal.registerIssuedWithRefs).toHaveBeenCalledTimes(1);
        });

        it('первый запрос в работе: повтор получает 409', async () => {
            const ctx = await setup();
            let release: () => void = () => undefined;
            ctx.pdfBuild.mockImplementationOnce(
                () =>
                    new Promise(resolve => {
                        release = () =>
                            resolve({
                                documents: [invoiceDoc()],
                                notBuiltReason: undefined,
                            });
                    }),
            );

            const firstRun = ctx.useCase.execute(makeDto(), '447');
            // первый дошёл до сборки: замок уже взят
            await new Promise(resolve => setImmediate(resolve));
            await new Promise(resolve => setImmediate(resolve));
            const second = ctx.useCase.execute(makeDto(), '447');

            await expect(second).rejects.toBeInstanceOf(ConflictException);
            await expect(second).rejects.toThrow('Счёт уже формируется');
            release();
            await expect(firstRun).resolves.toBeDefined();
            expect(ctx.saveDocuments).toHaveBeenCalledTimes(1);
        });

        it('другой operationId: отдельная выдача', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto(), '447');
            await ctx.useCase.execute(
                makeDto({
                    operationId: '11111111-1111-4111-8111-111111111111',
                }),
                '447',
            );

            expect(ctx.saveDocuments).toHaveBeenCalledTimes(2);
        });

        it('упавшая выдача снимает замок: повтор возможен сразу', async () => {
            const ctx = await setup();
            ctx.pdfBuild.mockRejectedValueOnce(new Error('сбой'));

            await expect(ctx.useCase.execute(makeDto(), '447')).rejects.toThrow(
                'сбой',
            );
            await expect(
                ctx.useCase.execute(makeDto(), '447'),
            ).resolves.toBeDefined();
            expect(ctx.saveDocuments).toHaveBeenCalledTimes(1);
        });

        it('Redis недоступен: счёт выдаётся без защиты от повтора', async () => {
            const ctx = await setup({ redisBroken: true });

            const result = await ctx.useCase.execute(makeDto(), '447');

            expect(result.invoices).toHaveLength(1);
            expect(ctx.saveDocuments).toHaveBeenCalledTimes(1);
        });

        it('ответ хранится 15 минут под ключом портал + сделка + операция', async () => {
            const ctx = await setup();

            await ctx.useCase.execute(makeDto(), '447');

            const [resultKey] = [...ctx.memory.ttlByKey.keys()].filter(key =>
                key.includes(':result:'),
            );
            expect(ctx.memory.ttlByKey.get(resultKey)).toBe(15 * 60);
            expect(resultKey).toContain(`${DOMAIN}:105819:${OPERATION_ID}`);
        });
    });

    it('автор берётся из сессии', async () => {
        const ctx = await setup();

        await ctx.useCase.execute(makeDto({ requesterUserId: '999' }), '447');

        expect(ctx.saveDocuments).toHaveBeenCalledWith(
            expect.objectContaining({ userId: 447 }),
        );
    });
});
