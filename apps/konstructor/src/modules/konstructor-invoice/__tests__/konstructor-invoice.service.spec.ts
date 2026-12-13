import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import { Logger } from '@nestjs/common';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { KonstructorInvoiceService } from '../services/konstructor-invoice.service';
import { KonstructorInvoiceRepository } from '../repositories/konstructor-invoice.repository';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    IssuedInvoice,
    IssuedInvoiceInput,
    JOURNAL_WRITE_OUTCOME,
} from '../type/konstructor-invoice.type';

const input = (
    patch: Partial<IssuedInvoiceInput> = {},
): IssuedInvoiceInput => ({
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    providerRqId: 15,
    number: '112-551',
    issuedAt: new Date('2026-12-05T00:00:00Z'),
    sum: 45000,
    ...patch,
});

const stored = (patch: Partial<IssuedInvoice> = {}): IssuedInvoice => ({
    id: 'c0ffee00-0000-4000-8000-000000000001',
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    variantSmartId: null,
    providerRqId: 15,
    providerName: 'ООО фирма «Апрель»',
    providerInn: '2626006843',
    number: '112-551',
    issuedAt: new Date('2026-12-05T00:00:00Z'),
    clientInn: '7707083893',
    clientName: 'ООО «Ромашка»',
    clientType: 'org',
    sum: 45000,
    setKind: INVOICE_SET_KIND.general,
    setIndex: null,
    complectCode: 'office',
    complectTitle: 'Офис',
    contractType: 'Интернет',
    supplyTitle: 'Интернет 3 ОД',
    rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
    fileUrl: null,
    status: INVOICE_STATUS.issued,
    paidAt: null,
    paidSum: null,
    userId: null,
    fingerprint: null,
    version: 1,
    supersededAt: null,
    snapshot: null,
    ...patch,
});

const written = (invoice: IssuedInvoice) => ({
    invoice,
    outcome: JOURNAL_WRITE_OUTCOME.created,
    previous: [],
});

/** Моки методов репозитория отдельными функциями: так их можно проверять напрямую. */
const makeMocks = () => ({
    saveIssued: jest.fn(),
    findById: jest.fn(),
    findByRqNumber: jest.fn().mockResolvedValue([]),
    findPortalId: jest.fn(),
    findByNumber: jest.fn(),
    findOpenByClientInn: jest.fn(),
    reallocate: jest.fn(),
    findAllocations: jest.fn(),
    findActiveAllocationsByPayment: jest.fn(),
    findActiveAllocationsByOperation: jest.fn(),
    markCancelled: jest.fn(),
    setFingerprint: jest.fn(),
    findWithoutFingerprint: jest.fn(),
    findPaidByDeal: jest.fn(),
    list: jest.fn(),
    listByDeal: jest.fn(),
    deleteStale: jest.fn(),
});

describe('KonstructorInvoiceService', () => {
    let repository: ReturnType<typeof makeMocks>;
    let service: KonstructorInvoiceService;
    let appSettings: { resolve: jest.Mock };
    let providers: { findById: jest.Mock };

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        repository = makeMocks();
        appSettings = {
            resolve: jest.fn().mockResolvedValue({ onecInvoicesEnabled: true }),
        };
        providers = { findById: jest.fn() };
        service = new KonstructorInvoiceService(
            repository as unknown as KonstructorInvoiceRepository,
            appSettings as unknown as PortalAppSettingsService,
            providers as unknown as ProviderService,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it('записывает выданный счёт версией с отпечатком состава', async () => {
        const row = stored();
        repository.saveIssued.mockResolvedValue(written(row));

        await expect(service.registerIssued(input())).resolves.toBe(row);
        const [[saved]] = repository.saveIssued.mock.calls as Array<
            [{ fingerprint: string }]
        >;
        expect(saved).toEqual(expect.objectContaining(input()));
        expect(saved.fingerprint).toHaveLength(64);
    });

    it('тот же состав даёт тот же отпечаток, другая сумма — другой', async () => {
        repository.saveIssued.mockResolvedValue(written(stored()));

        await service.registerIssued(input());
        await service.registerIssued(input());
        await service.registerIssued(input({ sum: 50000 }));

        const calls = repository.saveIssued.mock.calls as Array<
            [{ fingerprint: string }]
        >;
        const [first, second, third] = calls.map(
            ([saved]) => saved.fingerprint,
        );
        expect(first).toBe(second);
        expect(third).not.toBe(first);
    });

    it('счёт без номера в журнал не пишется: оплата опознаёт счёт по номеру', async () => {
        await expect(
            service.registerIssued(input({ number: '  ' })),
        ).resolves.toBeNull();
        expect(repository.saveIssued).not.toHaveBeenCalled();
    });

    it('сбой записи журнала не роняет формирование документа', async () => {
        repository.saveIssued.mockRejectedValue(new Error('база недоступна'));

        await expect(service.registerIssued(input())).resolves.toBeNull();
    });

    it('поиск по номеру сужается ИНН нашей организации', async () => {
        repository.findByNumber.mockResolvedValue([stored()]);

        await service.findByNumber(1, '112-551', '2626006843');

        expect(repository.findByNumber).toHaveBeenCalledWith(
            1,
            '112-551',
            '2626006843',
        );
    });

    it('перераспределение оплаты идёт в репозиторий одной операцией', async () => {
        const allocation = {
            portalId: 1,
            operationId: 'op-1',
            paymentId: 'guid-1',
            invoiceId: 'c0ffee00-0000-4000-8000-000000000001',
            sum: 45000,
            paymentDate: null,
        };
        repository.reallocate.mockResolvedValue([]);

        await service.reallocate({ paymentId: 'guid-1' }, [allocation]);

        expect(repository.reallocate).toHaveBeenCalledWith(
            { paymentId: 'guid-1' },
            [allocation],
        );
    });

    it('backfill считает отпечатки строкам без него', async () => {
        repository.findWithoutFingerprint.mockResolvedValue([
            stored({ id: 'a' }),
            stored({ id: 'b', sum: 50000 }),
        ]);

        await expect(service.backfillFingerprints(1)).resolves.toBe(2);
        expect(repository.setFingerprint).toHaveBeenCalledTimes(2);
        const fingerprints = repository.setFingerprint.mock.calls as Array<
            [string, string]
        >;
        expect(fingerprints[0][1]).not.toBe(fingerprints[1][1]);
    });

    it('список счетов портала с фильтром и страницей идёт в репозиторий', async () => {
        const slice = { items: [stored()], total: 31 };
        repository.list.mockResolvedValue(slice);
        const filter = { status: INVOICE_STATUS.paid };
        const window = { page: 2, pageSize: 10, skip: 10, take: 10 };

        await expect(service.list(1, filter, window)).resolves.toBe(slice);
        expect(repository.list).toHaveBeenCalledWith(1, filter, window);
    });

    describe('счета одной генерации (событие «счета выданы»)', () => {
        const draft = (number: string) => ({
            number,
            setKind: INVOICE_SET_KIND.general,
            setIndex: 0,
            sum: 45000,
            rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
            complectCode: 'office',
            complectTitle: 'ГАРАНТ-Офис',
            contractType: 'internet',
            supplyTitle: 'Интернет 3 ОД',
            clientInn: '7707083893',
            clientName: 'ООО «Ромашка»',
            clientType: 'org',
            fileUrl: null,
        });
        const event = {
            domain: 'gsr.bitrix24.ru',
            dealId: 220625,
            userId: 7,
            providerId: 3,
            variantSmartId: 512,
            issuedAt: new Date('2026-12-05T09:00:00Z'),
            invoices: [draft('112-551'), draft('112-550')],
        };
        const refs = {
            portalId: 1,
            providerRqId: 15,
            providerName: 'ООО фирма «Апрель»',
            providerInn: '2626006843',
        };

        it('каждый счёт пишется со ссылками поставщика и сделки', async () => {
            repository.findPortalId.mockResolvedValue(refs.portalId);
            providers.findById.mockResolvedValue({
                id: refs.providerRqId,
                fullname: refs.providerName,
                name: 'Апрель',
                inn: ` ${refs.providerInn} `,
            });
            repository.saveIssued.mockResolvedValue(written(stored()));

            const result = await service.registerIssuedEvent(event);

            expect(result).toHaveLength(2);
            expect(repository.saveIssued).toHaveBeenCalledWith(
                expect.objectContaining({
                    ...refs,
                    number: '112-551',
                    dealId: 220625,
                    variantSmartId: 512,
                    userId: 7,
                    domain: 'gsr.bitrix24.ru',
                }),
            );
        });

        it('у поставщика нет реквизитов — журнал пропускается без ошибки', async () => {
            repository.findPortalId.mockResolvedValue(1);
            providers.findById.mockResolvedValue(null);

            await expect(service.registerIssuedEvent(event)).resolves.toEqual(
                [],
            );
            expect(repository.saveIssued).not.toHaveBeenCalled();
        });

        it('на портале «Счета и оплаты из 1С» выключены — журнал не пишется', async () => {
            appSettings.resolve.mockResolvedValue({
                onecInvoicesEnabled: false,
            });

            await expect(service.registerIssuedEvent(event)).resolves.toEqual(
                [],
            );
            expect(providers.findById).not.toHaveBeenCalled();
        });

        it('настройка не прочиталась — считаем выключенным', async () => {
            appSettings.resolve.mockRejectedValue(new Error('нет портала'));

            await expect(service.registerIssuedEvent(event)).resolves.toEqual(
                [],
            );
            expect(repository.saveIssued).not.toHaveBeenCalled();
        });

        it('поставщик не прочитался — журнал пропускается без ошибки', async () => {
            providers.findById.mockRejectedValue(new Error('база недоступна'));

            await expect(service.registerIssuedEvent(event)).resolves.toEqual(
                [],
            );
        });
    });
});
