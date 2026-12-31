import 'reflect-metadata';
import { Logger } from '@nestjs/common';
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
    ALLOCATED_NUMBER_SOURCE,
    INVOICE_NUMBER_DEAL_FIELD,
    InvoiceNumberGuardService,
} from '../services/invoice-number-guard.service';
import {
    baseNumberBudget,
    longestPlannedNumber,
} from '../lib/onec-number-length';

const DOMAIN = 'april-garant.bitrix24.ru';

const REFS: InvoiceProviderRefs = {
    portalId: 1,
    providerRqId: 7,
    providerName: 'ООО Гарант',
    providerInn: '2629006843',
};

const garantSet = (sum: number) => ({
    id: 0,
    rows: {
        garant: [
            {
                name: 'Гарант-Офис',
                complect: { type: 'prof', number: 1 },
                price: { quantity: 4, sum },
            },
        ],
    },
    total: [{ price: { sum } }],
});

const request = (patch: Record<string, unknown> = {}): InvoiceBuildRequest =>
    ({
        domain: DOMAIN,
        userId: 1,
        providerId: 3,
        clientType: 'org',
        contractType: 'service',
        supply: { name: 'Интернет 2 ОД' },
        recipient: { inn: '7708450296', companyName: 'test' },
        sets: { general: [garantSet(50432)], alternative: [] },
        invoice: {
            invoiceNumber: '112-6813',
            needGeneralInvoice: true,
            needManyInvoices: false,
        },
        ...patch,
    }) as unknown as InvoiceBuildRequest;

const planned = planInvoiceMetas(request());

/** Общий счёт и счёт на набор для сравнения: номера N и N-1. */
const plannedTwo = planInvoiceMetas(
    request({
        sets: { general: [garantSet(50432)], alternative: [garantSet(39292)] },
        invoice: {
            invoiceNumber: '',
            needGeneralInvoice: true,
            needManyInvoices: true,
        },
    }),
);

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
        itemUpdate?: jest.Mock;
        fieldExists?: boolean;
        /** Что отдаёт нумератор счетов; null — нумератора нет. */
        counterNumber?: string | null;
        /** Запасные номера по очереди, последний повторяется. */
        fallbacks?: string[];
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
        // запасной номер сверяется по всем реквизитам портала
        findByNumber: jest.fn((_portalId: number, number: string) =>
            Promise.resolve(options.versions ? options.versions(number) : []),
        ),
    };
    const fallbacks = [...(options.fallbacks ?? ['71223-5523'])];
    const counter = {
        getNextNumberIfConfigured: jest
            .fn()
            .mockResolvedValue(
                options.counterNumber === undefined
                    ? '112-6814'
                    : options.counterNumber,
            ),
        fallbackInvoiceNumber: jest.fn(() =>
            fallbacks.length > 1 ? (fallbacks.shift() ?? '') : fallbacks[0],
        ),
    };
    const dealUpdate = options.dealUpdate ?? jest.fn().mockResolvedValue({});
    const itemUpdate = options.itemUpdate ?? jest.fn().mockResolvedValue({});
    const portal = {
        getEntityFieldByCode: jest.fn(() =>
            options.fieldExists === false ? null : { code: 'invoice_number' },
        ),
        getFieldBitrixId: jest.fn(() => 'UF_CRM_INVOICE_NUMBER'),
        getSmartByType: jest.fn(() => ({
            entityTypeId: 1042,
            bitrixfields:
                options.fieldExists === false
                    ? []
                    : [
                          {
                              code: 'invoice_number',
                              bitrixCamelId: 'ufCrm11InvoiceNumber',
                          },
                      ],
        })),
    };
    const pbx = {
        init: jest.fn().mockResolvedValue({
            bitrix: {
                deal: { update: dealUpdate },
                item: { update: itemUpdate },
            },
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
        itemUpdate,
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

/** Предупреждения сторожа: текст и ушло ли в Telegram. */
const warnings = (spy: jest.SpyInstance) =>
    (
        spy.mock.calls as Array<[string, Record<string, unknown> | undefined]>
    ).map(([text, meta]) => ({
        text,
        telegram: meta?.telegram === true,
    }));

let warn: jest.SpyInstance;

beforeEach(() => {
    jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
    warn = jest
        .spyOn(Logger.prototype, 'warn')
        .mockImplementation(() => undefined);
});

afterEach(() => jest.restoreAllMocks());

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
        expect(ctx.counter.getNextNumberIfConfigured).not.toHaveBeenCalled();
        expect(ctx.counter.fallbackInvoiceNumber).not.toHaveBeenCalled();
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
        expect(ctx.counter.getNextNumberIfConfigured).toHaveBeenCalledWith(
            7,
            CounterType.INVOICE,
        );
        expect(ctx.counter.fallbackInvoiceNumber).not.toHaveBeenCalled();
        // запись поля сделки отдельный вызов после сборки
        expect(ctx.pbx.init).not.toHaveBeenCalled();
        expect(ctx.dealUpdate).not.toHaveBeenCalled();
    });

    it('номер занят, нумератора нет: запасной номер с местом под номера генерации, warn о нумераторе', async () => {
        const ctx = await setup({
            counterNumber: null,
            fallbacks: ['71223-5523'],
            versions: number => (number === '112-6813' ? [busyVersion()] : []),
        });

        const decision = await ctx.guard.decide(input());

        expect(decision).toEqual(
            expect.objectContaining({
                number: '71223-5523',
                renumbered: true,
                previousNumber: '112-6813',
            }),
        );
        expect(ctx.counter.fallbackInvoiceNumber).toHaveBeenCalledWith(7, 11);
        expect(warnings(warn)).toEqual([
            expect.objectContaining({
                text: expect.stringContaining(
                    'у реквизитов 7 нет нумератора счетов, выдан запасной номер № 71223-5523',
                ) as string,
            }),
        ]);
    });

    it('номер свободен, но номер второго счёта генерации длиннее 11: warn, номер без сокращения', async () => {
        const ctx = await setup();

        const decision = await ctx.guard.decide(
            input({ baseNumber: 'Г1-123-2026', planned: plannedTwo }),
        );

        expect(decision).toEqual(
            expect.objectContaining({
                number: 'Г1-123-2026',
                renumbered: false,
            }),
        );
        expect(warnings(warn)).toEqual([
            {
                text: expect.stringContaining(
                    '(в генерации до № Г1-123-2026-1) длиннее 11 знаков',
                ) as string,
                telegram: false,
            },
        ]);
    });

    it('журнал выключен: длину номера не проверяем, 1С его не увидит', async () => {
        const ctx = await setup({ enabled: false });

        await ctx.guard.decide(
            input({ baseNumber: 'Г1-123-2026', planned: plannedTwo }),
        );

        expect(warn).not.toHaveBeenCalled();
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
    const target = (patch: Record<string, unknown> = {}) => ({
        domain: DOMAIN,
        dealId: 105819,
        planned,
        ...patch,
    });

    it('нумератор настроен: следующий номер, запасной не нужен, журнал не читается', async () => {
        const ctx = await setup({ counterNumber: '9-1' });

        await expect(ctx.guard.allocate(REFS, target())).resolves.toEqual({
            number: '9-1',
            source: ALLOCATED_NUMBER_SOURCE.counter,
        });
        expect(ctx.counter.getNextNumberIfConfigured).toHaveBeenCalledWith(
            7,
            CounterType.INVOICE,
        );
        expect(ctx.counter.fallbackInvoiceNumber).not.toHaveBeenCalled();
        expect(ctx.invoices.findByRqNumber).not.toHaveBeenCalled();
        expect(warn).not.toHaveBeenCalled();
    });

    it('нумератора нет: запасной номер, сверенный с журналом, без ошибки', async () => {
        const ctx = await setup({ counterNumber: null });

        await expect(ctx.guard.allocate(REFS, target())).resolves.toEqual({
            number: '71223-5523',
            source: ALLOCATED_NUMBER_SOURCE.fallback,
        });
        expect(ctx.counter.fallbackInvoiceNumber).toHaveBeenCalledWith(7, 11);
        expect(ctx.invoices.findByNumber).toHaveBeenCalledWith(1, '71223-5523');
        expect(ctx.invoices.findByRqNumber).not.toHaveBeenCalled();
    });

    it('запасной номер занят другим составом: берётся следующий запасной', async () => {
        const ctx = await setup({
            counterNumber: null,
            fallbacks: ['71223-5523', '71223-1723'],
            versions: number =>
                number === '71223-5523' ? [busyVersion()] : [],
        });

        const allocated = await ctx.guard.allocate(REFS, target());

        expect(allocated?.number).toBe('71223-1723');
        expect(ctx.counter.fallbackInvoiceNumber).toHaveBeenCalledTimes(2);
    });

    it('несколько счетов в генерации: место под «-1», сверяются все номера генерации', async () => {
        const ctx = await setup({
            counterNumber: null,
            fallbacks: ['712-55'],
        });

        await ctx.guard.allocate(REFS, target({ planned: plannedTwo }));

        expect(ctx.counter.fallbackInvoiceNumber).toHaveBeenCalledWith(7, 9);
        const checked = ctx.invoices.findByNumber.mock.calls.map(
            ([, number]) => number,
        );
        expect(checked).toEqual(['712-55', '712-55-1']);
    });

    it('свободного запасного номера нет за все попытки: null и тревога', async () => {
        const ctx = await setup({
            counterNumber: null,
            fallbacks: ['71223-5523'],
            versions: () => [busyVersion()],
        });

        await expect(ctx.guard.allocate(REFS, target())).resolves.toBeNull();
        expect(ctx.counter.fallbackInvoiceNumber).toHaveBeenCalledTimes(10);
        expect(warnings(warn)).toEqual([
            {
                text: expect.stringContaining(
                    'свободный запасной номер подобрать не удалось',
                ) as string,
                telegram: true,
            },
        ]);
    });

    it('сверка с журналом упала: запасной номер выдаётся без неё', async () => {
        const ctx = await setup({ counterNumber: null });
        ctx.invoices.findByNumber.mockRejectedValue(new Error('БД'));

        await expect(ctx.guard.allocate(REFS, target())).resolves.toEqual({
            number: '71223-5523',
            source: ALLOCATED_NUMBER_SOURCE.fallback,
        });
    });

    it('warn «нет нумератора» на каждый счёт, в Telegram раз в сутки на реквизиты', async () => {
        const ctx = await setup({ counterNumber: null });

        await ctx.guard.allocate(REFS, target());
        await ctx.guard.allocate(REFS, target());
        await ctx.guard.allocate(
            { ...REFS, providerRqId: 8 },
            target({ dealId: 105820 }),
        );

        expect(warnings(warn)).toEqual([
            {
                text: expect.stringContaining(
                    'у реквизитов 7 нет нумератора счетов, выдан запасной номер № 71223-5523',
                ) as string,
                telegram: true,
            },
            {
                text: expect.stringContaining('у реквизитов 7') as string,
                telegram: false,
            },
            {
                text: expect.stringContaining('у реквизитов 8') as string,
                telegram: true,
            },
        ]);
    });

    it('номер нумератора в 11 знаков, номер второго счёта генерации длиннее: warn владельцу', async () => {
        const ctx = await setup({ counterNumber: 'Г1-123-2026' });

        const allocated = await ctx.guard.allocate(
            REFS,
            target({ planned: plannedTwo }),
        );

        expect(allocated?.number).toBe('Г1-123-2026');
        expect(warnings(warn)).toEqual([
            {
                text: expect.stringContaining(
                    'номер счёта № Г1-123-2026 (в генерации до № Г1-123-2026-1) длиннее 11 знаков',
                ) as string,
                telegram: false,
            },
        ]);
    });
});

describe('длина номеров генерации для 1С', () => {
    it('место под базовый номер: один счёт — 11, два — 9', () => {
        expect(baseNumberBudget([])).toBe(11);
        expect(baseNumberBudget(planned)).toBe(11);
        expect(baseNumberBudget(plannedTwo)).toBe(9);
    });

    it('самый длинный номер генерации — с наибольшим «-N»', () => {
        expect(longestPlannedNumber('112-6813', planned)).toBe('112-6813');
        expect(longestPlannedNumber('112-6813', plannedTwo)).toBe('112-6813-1');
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

describe('InvoiceNumberGuardService.writeNextPeriodNumber', () => {
    it('пишет номер в элемент следующего периода, сделка не тронута', async () => {
        const ctx = await setup();

        const result = await ctx.guard.writeNextPeriodNumber(DOMAIN, 77, '16');

        expect(result).toEqual({ written: true, reason: 'записано' });
        expect(ctx.portal.getSmartByType).toHaveBeenCalledWith('service_offer');
        expect(ctx.itemUpdate).toHaveBeenCalledWith(77, '1042', {
            ufCrm11InvoiceNumber: '16',
        });
        expect(ctx.dealUpdate).not.toHaveBeenCalled();
    });

    it('поля на смарте нет: не записано, причина названа', async () => {
        const ctx = await setup({ fieldExists: false });

        const result = await ctx.guard.writeNextPeriodNumber(DOMAIN, 77, '16');

        expect(result).toEqual({
            written: false,
            reason: 'поля нет на портале',
        });
        expect(ctx.itemUpdate).not.toHaveBeenCalled();
    });

    it('Битрикс отказал: не записано, исключения нет', async () => {
        const ctx = await setup({
            itemUpdate: jest.fn().mockRejectedValue(new Error('отказ')),
        });

        const result = await ctx.guard.writeNextPeriodNumber(DOMAIN, 77, '16');

        expect(result).toEqual({
            written: false,
            reason: 'не записано: отказ',
        });
    });
});
