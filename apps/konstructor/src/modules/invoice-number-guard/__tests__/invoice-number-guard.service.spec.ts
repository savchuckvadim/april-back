import 'reflect-metadata';
import { Test } from '@nestjs/testing';
import { PBXService } from '@lib/pbx';
import {
    CounterNumberService,
    CounterType,
} from '@lib/portal-lib/konstructor/document-counter';
import {
    KonstructorInvoiceService,
    type InvoiceProviderRefs,
    type IssuedInvoice,
} from '@app/konstructor/modules/konstructor-invoice';
import { planInvoiceMetas } from '@app/konstructor/offer-word/lib/invoice-plan.util';
import type { InvoiceBuildRequest } from '@app/konstructor/offer-word/types/invoice-build-request.type';
import {
    INVOICE_NUMBER_DEAL_FIELD,
    InvoiceNumberGuardService,
} from '../services/invoice-number-guard.service';

const DOMAIN = 'april-garant.bitrix24.ru';

const REFS: InvoiceProviderRefs = {
    portalId: 1,
    providerRqId: 7,
    providerName: 'ООО Гарант',
    providerInn: '2629006843',
};

const request = (): InvoiceBuildRequest =>
    ({
        domain: DOMAIN,
        userId: 1,
        providerId: 3,
        clientType: 'org',
        contractType: 'service',
        supply: { name: 'Интернет 2 ОД' },
        recipient: { inn: '7708450296', companyName: 'test' },
        sets: {
            general: [
                {
                    id: 0,
                    rows: {
                        garant: [
                            {
                                name: 'Гарант-Офис',
                                complect: { type: 'prof', number: 1 },
                                price: { quantity: 4, sum: 50432 },
                            },
                        ],
                    },
                    total: [{ price: { sum: 50432 } }],
                },
            ],
            alternative: [],
        },
        invoice: {
            invoiceNumber: '112-6813',
            needGeneralInvoice: true,
            needManyInvoices: false,
        },
    }) as unknown as InvoiceBuildRequest;

const planned = planInvoiceMetas(request());

/** Версия номера в журнале с другим составом: конфликт. */
const busyVersion = () =>
    ({
        ...planned[0].meta,
        sum: 39292,
        complectTitle: 'Гарант-Бухгалтер',
        fingerprint: null,
        version: 1,
    }) as unknown as IssuedInvoice;

const setup = async (
    options: {
        enabled?: boolean;
        refs?: InvoiceProviderRefs | null;
        versions?: (number: string) => IssuedInvoice[];
        dealUpdate?: jest.Mock;
        fieldExists?: boolean;
    } = {},
) => {
    const invoices = {
        isEnabled: jest.fn().mockResolvedValue(options.enabled ?? true),
        resolveProviderRefs: jest
            .fn()
            .mockResolvedValue(
                options.refs === undefined ? REFS : options.refs,
            ),
        findByRqNumber: jest.fn((_rqId: number, number: string) =>
            Promise.resolve(options.versions ? options.versions(number) : []),
        ),
    };
    const counter = {
        getNextNumber: jest.fn().mockResolvedValue('112-6814'),
        getNextNumberIfConfigured: jest.fn().mockResolvedValue('9-1'),
    };
    const dealUpdate = options.dealUpdate ?? jest.fn().mockResolvedValue({});
    const portal = {
        getEntityFieldByCode: jest.fn(() =>
            options.fieldExists === false ? null : { code: 'invoice_number' },
        ),
        getFieldBitrixId: jest.fn(() => 'UF_CRM_INVOICE_NUMBER'),
    };
    const pbx = {
        init: jest.fn().mockResolvedValue({
            bitrix: { deal: { update: dealUpdate } },
            PortalModel: portal,
        }),
    };
    const moduleRef = await Test.createTestingModule({
        providers: [
            InvoiceNumberGuardService,
            { provide: KonstructorInvoiceService, useValue: invoices },
            { provide: CounterNumberService, useValue: counter },
            { provide: PBXService, useValue: pbx },
        ],
    }).compile();
    return {
        guard: moduleRef.get(InvoiceNumberGuardService),
        invoices,
        counter,
        pbx,
        dealUpdate,
        portal,
    };
};

const input = (patch: Record<string, unknown> = {}) => ({
    domain: DOMAIN,
    dealId: 105819,
    providerId: 3,
    baseNumber: '112-6813',
    planned,
    ...patch,
});

describe('InvoiceNumberGuardService.decide', () => {
    it('номер свободен: оставлен, нумератор и сделка не трогаются', async () => {
        const ctx = await setup();

        const decision = await ctx.guard.decide(input());

        expect(decision).toEqual({
            number: '112-6813',
            renumbered: false,
            previousNumber: null,
            warning: null,
        });
        expect(ctx.counter.getNextNumber).not.toHaveBeenCalled();
        expect(ctx.dealUpdate).not.toHaveBeenCalled();
    });

    it('номер занят другим составом: новый номер у нумератора, в сделку НЕ пишется', async () => {
        const ctx = await setup({
            versions: number => (number === '112-6813' ? [busyVersion()] : []),
        });

        const decision = await ctx.guard.decide(input());

        expect(decision).toEqual(
            expect.objectContaining({
                number: '112-6814',
                renumbered: true,
                previousNumber: '112-6813',
            }),
        );
        expect(decision.warning).toContain('112-6814');
        expect(decision.warning).not.toContain('записан в сделку');
        expect(ctx.counter.getNextNumber).toHaveBeenCalledWith(
            7,
            CounterType.INVOICE,
        );
        // запись поля сделки отдельный вызов после сборки
        expect(ctx.pbx.init).not.toHaveBeenCalled();
        expect(ctx.dealUpdate).not.toHaveBeenCalled();
    });

    it('журнал и реквизиты из контекста не читаются повторно', async () => {
        const ctx = await setup({ enabled: false });

        const decision = await ctx.guard.decide(
            input({ journal: { enabled: true, refs: REFS } }),
        );

        expect(decision.renumbered).toBe(false);
        expect(ctx.invoices.isEnabled).not.toHaveBeenCalled();
        expect(ctx.invoices.resolveProviderRefs).not.toHaveBeenCalled();
        expect(ctx.invoices.findByRqNumber).toHaveBeenCalledWith(7, '112-6813');
    });

    it('журнал из контекста выключен: номер оставлен без чтения базы', async () => {
        const ctx = await setup();

        const decision = await ctx.guard.decide(
            input({ journal: { enabled: false, refs: REFS } }),
        );

        expect(decision.renumbered).toBe(false);
        expect(ctx.invoices.findByRqNumber).not.toHaveBeenCalled();
    });

    it('пустой номер: оставлен как есть', async () => {
        const ctx = await setup();

        const decision = await ctx.guard.decide(input({ baseNumber: '' }));

        expect(decision.number).toBe('');
        expect(decision.renumbered).toBe(false);
    });

    it('сбой журнала: номер из запроса, не исключение', async () => {
        const ctx = await setup();
        ctx.invoices.isEnabled.mockRejectedValue(new Error('БД'));

        const decision = await ctx.guard.decide(input());

        expect(decision.number).toBe('112-6813');
        expect(decision.renumbered).toBe(false);
    });
});

describe('InvoiceNumberGuardService.allocate', () => {
    it('нумератор настроен: следующий номер', async () => {
        const ctx = await setup();

        await expect(ctx.guard.allocate(REFS)).resolves.toBe('9-1');
        expect(ctx.counter.getNextNumberIfConfigured).toHaveBeenCalledWith(
            7,
            CounterType.INVOICE,
        );
    });

    it('нумератора нет: null', async () => {
        const ctx = await setup();
        ctx.counter.getNextNumberIfConfigured.mockResolvedValue(null);

        await expect(ctx.guard.allocate(REFS)).resolves.toBeNull();
    });
});

describe('InvoiceNumberGuardService.writeDealNumber', () => {
    it('пишет номер в поле сделки', async () => {
        const ctx = await setup();

        const result = await ctx.guard.writeDealNumber(DOMAIN, 105819, '9-1');

        expect(result).toEqual({ written: true, reason: 'записано' });
        expect(ctx.portal.getEntityFieldByCode).toHaveBeenCalledWith(
            'deal',
            INVOICE_NUMBER_DEAL_FIELD,
        );
        expect(ctx.dealUpdate).toHaveBeenCalledWith(105819, {
            UF_CRM_INVOICE_NUMBER: '9-1',
        });
    });

    it('поля нет на портале: не записано, причина названа', async () => {
        const ctx = await setup({ fieldExists: false });

        const result = await ctx.guard.writeDealNumber(DOMAIN, 105819, '9-1');

        expect(result).toEqual({
            written: false,
            reason: 'поля нет на портале',
        });
        expect(ctx.dealUpdate).not.toHaveBeenCalled();
    });

    it('Битрикс отказал: не записано, исключения нет', async () => {
        const ctx = await setup({
            dealUpdate: jest.fn().mockRejectedValue(new Error('отказ')),
        });

        const result = await ctx.guard.writeDealNumber(DOMAIN, 105819, '9-1');

        expect(result).toEqual({
            written: false,
            reason: 'не записано: отказ',
        });
    });

    it('сделки нет: не записано', async () => {
        const ctx = await setup();

        const result = await ctx.guard.writeDealNumber(DOMAIN, null, '9-1');

        expect(result.written).toBe(false);
        expect(ctx.pbx.init).not.toHaveBeenCalled();
    });
});
