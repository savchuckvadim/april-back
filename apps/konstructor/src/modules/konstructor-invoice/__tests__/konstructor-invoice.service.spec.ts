import { ProviderService } from '@lib/portal-lib/konstructor/provider';
import { ConflictException, Logger, NotFoundException } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PortalAppSettingsService } from '@lib/portal-lib/store/app-settings';
import { KonstructorInvoiceService } from '../services/konstructor-invoice.service';
import { KonstructorInvoiceRepository } from '../repositories/konstructor-invoice.repository';
import { InvoiceSideEffectsService } from '../services/invoice-side-effects.service';
import {
    INVOICE_ACTION_DENIAL,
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
    managerUserId: null,
    fingerprint: null,
    version: 1,
    supersededAt: null,

    diskFileId: null,

    cancelledAt: null,

    cancelledByUserId: null,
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
    findIssuedNumbers: jest.fn().mockResolvedValue([]),
    findByNumbers: jest.fn().mockResolvedValue([]),
    findOpenByClientInns: jest.fn().mockResolvedValue([]),
    findOpenByClientInn: jest.fn(),
    reallocate: jest.fn(),
    findAllocations: jest.fn(),
    findActiveAllocationsByPayment: jest.fn(),
    findActiveAllocationsByOperation: jest.fn(),
    cancel: jest.fn(),
    restore: jest.fn(),
    remove: jest.fn(),
    findByDeal: jest.fn(),
    findPaymentFootprint: jest.fn(),
    findPayLinkedIds: jest.fn().mockResolvedValue(new Set<string>()),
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
    let sideEffects: { commentOnDeal: jest.Mock; deleteDiskFile: jest.Mock };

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
        sideEffects = {
            commentOnDeal: jest.fn().mockResolvedValue(undefined),
            deleteDiskFile: jest.fn().mockResolvedValue(undefined),
        };
        service = new KonstructorInvoiceService(
            repository as unknown as KonstructorInvoiceRepository,
            appSettings as unknown as PortalAppSettingsService,
            providers as unknown as ProviderService,
            sideEffects as unknown as InvoiceSideEffectsService,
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

    describe('сверка номеров из оплаты 1С с журналом', () => {
        /**
         * Журнал в памяти с тем же отбором, что SQL репозитория: подстрока
         * цифр или точное значение, без аннулированных, без повторов пары
         * «номер + ИНН организации».
         */
        const journalOf = (
            rows: Array<{
                number: string;
                status?: IssuedInvoice['status'];
                clientInn?: string | null;
                providerInn?: string | null;
            }>,
        ) =>
            jest.fn(
                (
                    _portalId: number,
                    query: {
                        digits: readonly string[];
                        exact: readonly string[];
                    },
                ) => {
                    const picked = rows.filter(
                        row =>
                            row.status !== INVOICE_STATUS.cancelled &&
                            (query.digits.some(digits =>
                                row.number.includes(digits),
                            ) ||
                                query.exact.includes(row.number)),
                    );
                    const unique = new Map(
                        picked.map(row => [
                            `${row.number}|${row.providerInn ?? ''}`,
                            {
                                number: row.number,
                                providerInn: row.providerInn ?? null,
                            },
                        ]),
                    );
                    return Promise.resolve([...unique.values()]);
                },
            );

        it('один запрос: самая длинная группа цифр, короткие номера — точным значением', async () => {
            repository.findIssuedNumbers.mockResolvedValue([]);

            await service.matchIssuedNumbers(1, [
                'г1 - 15',
                'CT-15',
                'Г1-15',
                '7',
                'Г1',
                '112-6813',
            ]);

            expect(repository.findIssuedNumbers).toHaveBeenCalledTimes(1);
            expect(repository.findIssuedNumbers).toHaveBeenCalledWith(1, {
                digits: ['15', '6813'],
                exact: ['7', 'Г1'],
            });
        });

        it('связка с журналом: регистр, пробелы у дефиса, похожие буквы, все написания и ИНН организации', async () => {
            repository.findIssuedNumbers = journalOf([
                { number: 'Г1-15', providerInn: '2629006843' },
                { number: 'СТ-15', providerInn: '2629006843' },
                { number: 'CT-15', providerInn: '7700000000' },
                { number: 'Г1-150' },
                { number: '7', providerInn: '2629006843' },
                { number: 'Г1-16', status: INVOICE_STATUS.cancelled },
            ]);

            const found = await service.matchIssuedNumbers(1, [
                'г1 - 15',
                'ct-15',
                '7',
                'Г1-16',
                'оплата',
            ]);

            expect(found).toEqual([
                { key: 'Г1-15', number: 'Г1-15', providerInn: '2629006843' },
                { key: 'CT-15', number: 'СТ-15', providerInn: '2629006843' },
                { key: 'CT-15', number: 'CT-15', providerInn: '7700000000' },
                { key: '7', number: '7', providerInn: '2629006843' },
            ]);
        });

        it('счёт другого клиента тоже найден: ИНН клиента сверка не сужает', async () => {
            repository.findIssuedNumbers = journalOf([
                { number: 'Г1-15', clientInn: '1111111111' },
            ]);

            const found = await service.matchIssuedNumbers(1, ['Г1-15']);

            expect(found.map(match => match.number)).toEqual(['Г1-15']);
        });

        it('кандидатов нет: журнал не читается', async () => {
            const found = await service.matchIssuedNumbers(1, ['', '  ']);

            expect(found).toEqual([]);
            expect(repository.findIssuedNumbers).not.toHaveBeenCalled();
        });
    });

    describe('номер уже выдан по другой сделке', () => {
        it('конфликт: строка записана, в лог warn с Telegram', async () => {
            const warn = jest.spyOn(Logger.prototype, 'warn');
            const row = stored({ dealId: 220626, version: 2 });
            repository.saveIssued.mockResolvedValue({
                invoice: row,
                outcome: JOURNAL_WRITE_OUTCOME.conflict,
                previous: [stored()],
            });

            await expect(
                service.registerIssued(input({ dealId: 220626 })),
            ).resolves.toBe(row);
            const [[text, meta]] = warn.mock.calls as Array<
                [string, Record<string, unknown>]
            >;
            expect(text).toContain('конфликт номера');
            expect(meta).toEqual(expect.objectContaining({ telegram: true }));
        });

        it('тот же состав у другой сделки: строку другой сделки не отдаём, счёт не записан', async () => {
            repository.saveIssued.mockResolvedValue({
                invoice: stored(),
                outcome: JOURNAL_WRITE_OUTCOME.taken,
                previous: [],
            });

            await expect(
                service.registerIssued(input({ dealId: 220626 })),
            ).resolves.toBeNull();
        });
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

        it('вариант счёта из черновика сильнее варианта события', async () => {
            repository.findPortalId.mockResolvedValue(refs.portalId);
            providers.findById.mockResolvedValue({
                id: refs.providerRqId,
                fullname: refs.providerName,
                inn: refs.providerInn,
            });
            repository.saveIssued.mockResolvedValue(written(stored()));

            await service.registerIssuedEvent({
                ...event,
                variantSmartId: null,
                invoices: [
                    {
                        ...draft('112-551'),
                        variantSmartId: 777,
                        diskFileId: 41,
                    },
                    draft('112-550'),
                ],
            });

            const calls = repository.saveIssued.mock.calls as Array<
                [{ variantSmartId: number | null; diskFileId?: number | null }]
            >;
            expect(calls[0][0]).toMatchObject({
                variantSmartId: 777,
                diskFileId: 41,
            });
            expect(calls[1][0].variantSmartId).toBeNull();
        });

        it('менеджер из подписи счёта пишется рядом с тем, кто выставил; нет его — null', async () => {
            repository.findPortalId.mockResolvedValue(refs.portalId);
            providers.findById.mockResolvedValue({
                id: refs.providerRqId,
                fullname: refs.providerName,
                inn: refs.providerInn,
            });
            repository.saveIssued.mockResolvedValue(written(stored()));

            await service.registerIssuedEvent({
                ...event,
                managerUserId: 501,
                invoices: [draft('112-551')],
            });
            await service.registerIssuedEvent({
                ...event,
                invoices: [draft('112-550')],
            });

            const calls = repository.saveIssued.mock.calls as Array<
                [{ userId: number | null; managerUserId: number | null }]
            >;
            expect(calls[0][0]).toMatchObject({
                userId: 7,
                managerUserId: 501,
            });
            expect(calls[1][0]).toMatchObject({
                userId: 7,
                managerUserId: null,
            });
        });

        it('на портале «Счета и оплаты из 1С» выключены — журнал не пишется', async () => {
            appSettings.resolve.mockResolvedValue({
                onecInvoicesEnabled: false,
                konstructorInvoicesEnabled: false,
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

    describe('включение журнала по настройкам портала', () => {
        it.each([
            ['обе выключены', {}, false, false],
            [
                'только «Счета в конструкторе»',
                { konstructorInvoicesEnabled: true },
                true,
                false,
            ],
            [
                'только «Счета и оплаты из 1С»',
                { onecInvoicesEnabled: true },
                true,
                true,
            ],
            [
                'обе включены',
                { konstructorInvoicesEnabled: true, onecInvoicesEnabled: true },
                true,
                true,
            ],
        ])('%s', async (_label, settings, journal, onec) => {
            appSettings.resolve.mockResolvedValue(settings);

            await expect(service.isEnabled('gsr.bitrix24.ru')).resolves.toBe(
                journal,
            );
            // доступ 1С держится строго на onec_invoices_enabled
            await expect(
                service.isOnecEnabled('gsr.bitrix24.ru'),
            ).resolves.toBe(onec);
        });

        it('настройки не прочитались — выключено', async () => {
            appSettings.resolve.mockRejectedValue(new Error('нет портала'));

            await expect(service.isEnabled('gsr.bitrix24.ru')).resolves.toBe(
                false,
            );
            await expect(
                service.isOnecEnabled('gsr.bitrix24.ru'),
            ).resolves.toBe(false);
        });
    });

    describe('счета сделки', () => {
        it('действия считаются по статусу и активным долям одним запросом на все счета', async () => {
            const open = stored({ id: 'a' });
            const withShare = stored({ id: 'b' });
            const cancelled = stored({
                id: 'c',
                status: INVOICE_STATUS.cancelled,
            });
            repository.findByDeal.mockResolvedValue([
                open,
                withShare,
                cancelled,
            ]);
            const removedBefore = stored({
                id: 'd',
                status: INVOICE_STATUS.cancelled,
            });
            repository.findByDeal.mockResolvedValue([
                open,
                withShare,
                cancelled,
                removedBefore,
            ]);
            // у «d» были доли, снятые раньше: удалять нельзя
            repository.findPaymentFootprint.mockResolvedValue({
                active: new Set(['b']),
                history: new Set(['b', 'd']),
            });

            const found = await service.findByDeal(1, 220625, 512);

            expect(repository.findByDeal).toHaveBeenCalledWith(1, 220625, 512);
            expect(repository.findPaymentFootprint).toHaveBeenCalledTimes(1);
            expect(repository.findPaymentFootprint).toHaveBeenCalledWith([
                'a',
                'b',
                'c',
                'd',
            ]);
            expect(found.map(item => item.actions)).toEqual([
                { canCancel: true, canRestore: false, canRemove: false },
                { canCancel: false, canRestore: false, canRemove: false },
                { canCancel: false, canRestore: true, canRemove: true },
                { canCancel: false, canRestore: true, canRemove: false },
            ]);
        });
    });

    describe('аннулирование, возврат, удаление', () => {
        const cancelled = (patch: Partial<IssuedInvoice> = {}) =>
            stored({
                status: INVOICE_STATUS.cancelled,
                cancelledAt: new Date('2026-12-16T09:00:00Z'),
                cancelledByUserId: 447,
                ...patch,
            });

        it('аннулирование неоплаченного: комментарий в сделку', async () => {
            const row = cancelled();
            repository.cancel.mockResolvedValue({ ok: true, invoice: row });

            await expect(service.cancel(row.id, 447)).resolves.toBe(row);

            expect(repository.cancel).toHaveBeenCalledWith(row.id, 447);
            expect(sideEffects.commentOnDeal).toHaveBeenCalledWith(
                row,
                'cancelled',
                447,
            );
        });

        it('аннулирование счёта с выданной ссылкой на оплату: в комментарии предупреждение', async () => {
            const row = cancelled();
            repository.cancel.mockResolvedValue({ ok: true, invoice: row });
            repository.findPayLinkedIds.mockResolvedValue(new Set([row.id]));

            await service.cancel(row.id, 447);

            expect(sideEffects.commentOnDeal).toHaveBeenCalledWith(
                row,
                'cancelled',
                447,
                expect.stringContaining(
                    'ссылка на оплату, она продолжает работать',
                ),
            );
        });

        it('удаление счёта с выданной ссылкой на оплату: 400 с кодом, в журнале ничего не меняется', async () => {
            const row = cancelled();
            repository.findPayLinkedIds.mockResolvedValue(new Set([row.id]));

            const caught: unknown = await service
                .remove(row.id, 447)
                .catch((e: unknown) => e);

            expect(caught).toBeInstanceOf(UserInputException);
            expect(caught).toMatchObject({
                message:
                    'По счёту выдана ссылка на оплату: удалить его нельзя, только аннулировать',
                details: { code: 'INVOICE_HAS_PAY_LINK' },
            });
            expect(repository.remove).not.toHaveBeenCalled();
            expect(sideEffects.deleteDiskFile).not.toHaveBeenCalled();
            expect(sideEffects.commentOnDeal).not.toHaveBeenCalled();
        });

        it('аннулирование при оплате или долях платежей: 409, комментария нет', async () => {
            const paid = stored({ status: INVOICE_STATUS.paid });
            repository.cancel.mockResolvedValue({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.hasPayments,
                invoice: paid,
            });

            await expect(service.cancel(paid.id, 447)).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(sideEffects.commentOnDeal).not.toHaveBeenCalled();
        });

        it('счёта нет: 404', async () => {
            repository.cancel.mockResolvedValue({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notFound,
            });

            await expect(service.cancel('нет', 447)).rejects.toBeInstanceOf(
                NotFoundException,
            );
        });

        it('возврат аннулированного: комментарий в сделку', async () => {
            const row = stored();
            repository.restore.mockResolvedValue({ ok: true, invoice: row });

            await expect(service.restore(row.id, 447)).resolves.toBe(row);

            expect(sideEffects.commentOnDeal).toHaveBeenCalledWith(
                row,
                'restored',
                447,
            );
        });

        it('возврат неаннулированного: 409', async () => {
            repository.restore.mockResolvedValue({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notCancelled,
                invoice: stored(),
            });

            await expect(service.restore('x', 447)).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(sideEffects.commentOnDeal).not.toHaveBeenCalled();
        });

        it('удаление аннулированного: файл с Диска и комментарий в сделку', async () => {
            const row = cancelled({ diskFileId: 9001 });
            repository.remove.mockResolvedValue({ ok: true, invoice: row });

            await service.remove(row.id, 447);

            expect(sideEffects.deleteDiskFile).toHaveBeenCalledWith(row);
            expect(sideEffects.commentOnDeal).toHaveBeenCalledWith(
                row,
                'removed',
                447,
            );
        });

        it('удаление неаннулированного: 409, Диск не трогаем', async () => {
            repository.remove.mockResolvedValue({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notCancelled,
                invoice: stored(),
            });

            await expect(service.remove('x', 447)).rejects.toBeInstanceOf(
                ConflictException,
            );
            expect(sideEffects.deleteDiskFile).not.toHaveBeenCalled();
            expect(sideEffects.commentOnDeal).not.toHaveBeenCalled();
        });
    });
});
