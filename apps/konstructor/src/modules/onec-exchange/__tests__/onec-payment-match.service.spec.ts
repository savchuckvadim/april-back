import { Logger } from '@nestjs/common';
import type {
    AllocationRelease,
    InvoiceAllocation,
    InvoiceAllocationInput,
    InvoicePaymentChange,
    IssuedInvoice,
    IssuedNumberMatch,
    KonstructorInvoiceService,
} from '@app/konstructor/modules/konstructor-invoice';
import { InvoiceCancelledError } from '@app/konstructor/modules/konstructor-invoice';
import { resolveInvoicePaidStatus } from '@app/konstructor/modules/konstructor-invoice/lib/invoice-paid-status';
import { OnecPaymentMatchService } from '../services/onec-payment-match.service';
import { OnecPaymentRepository } from '../repositories/onec-payment.repository';
import { OnecInvoicePaymentPublisher } from '../services/onec-invoice-payment-publisher.service';
import { extractInvoiceNumberCandidates } from '../lib/extract-invoice-numbers';
import {
    longestDigitGroup,
    normalizeInvoiceNumber,
} from '@app/konstructor/modules/konstructor-invoice/lib/normalize-invoice-number';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentRecord,
} from '../type/onec-payment.type';

const invoice = (
    id: string,
    number: string,
    sum: number,
    patch: Partial<IssuedInvoice> = {},
): IssuedInvoice => ({
    id,
    portalId: 1,
    domain: 'april-garant.bitrix24.ru',
    dealId: 37898,
    variantSmartId: null,
    userId: 1,
    managerUserId: null,
    providerRqId: 5,
    providerName: 'ООО фирма «Апрель»',
    providerInn: '2629006843',
    number,
    issuedAt: new Date('2026-12-13T00:00:00Z'),
    clientInn: '7708450296',
    clientName: 'test',
    clientType: 'org_state',
    sum,
    setKind: 'general',
    setIndex: 0,
    complectCode: 'prof',
    complectTitle: 'Гарант-Офис',
    contractType: 'service',
    supplyTitle: 'Интернет 2 ОД',
    rows: [],
    fileUrl: null,
    status: 'issued',
    paidAt: null,
    paidSum: null,
    fingerprint: null,
    version: 1,
    supersededAt: null,

    diskFileId: null,

    cancelledAt: null,

    cancelledByUserId: null,
    snapshot: null,
    ...patch,
});

const record = (patch: Partial<OnecPaymentRecord> = {}): OnecPaymentRecord => ({
    id: 'op-1',
    portalId: 1,
    paymentId: 'guid-A',
    status: ONEC_PAYMENT_STATUS.paid,
    number: '245',
    paymentDate: new Date('2026-12-13T00:00:00Z'),
    inn: '7708450296',
    orgInn: null,
    sum: 50432,
    purpose: null,
    invoiceId: null,
    state: ONEC_PAYMENT_STATE.queued,
    matchType: null,
    invoices: [{ number: '112-6813', sum: 50432, date: null }],
    error: null,
    receivedAt: new Date('2026-12-13T09:00:00Z'),
    processedAt: null,
    ...patch,
});

/**
 * Журнал в памяти с настоящими правилами долей: снятие по платежу, новые
 * доли, пересчёт статуса и оплаченной суммы.
 */
class FakeJournal {
    invoices: IssuedInvoice[] = [];
    allocations: InvoiceAllocation[] = [];
    /** Сколько раз номера оплаты сверялись с журналом. */
    matchCalls = 0;
    private seq = 0;
    /** Что случается между выбором счёта и записью доли (параллельное действие менеджера). */
    beforeReallocate: (() => void) | null = null;

    add(...items: IssuedInvoice[]) {
        this.invoices.push(...items);
    }

    get(id: string): IssuedInvoice {
        const found = this.invoices.find(item => item.id === id);
        if (!found) throw new Error(`нет счёта ${id}`);
        return found;
    }

    service(): KonstructorInvoiceService {
        return {
            // как журнал: отбор по самой длинной группе цифр (короткие —
            // точным значением), без аннулированных, сравнение normalizeInvoiceNumber
            matchIssuedNumbers: (
                _portalId: number,
                candidates: readonly string[],
            ) => {
                this.matchCalls += 1;
                const wanted = new Set(candidates.map(normalizeInvoiceNumber));
                const digits = [...wanted]
                    .map(longestDigitGroup)
                    .filter(group => group.length >= 2);
                const exact = candidates.flatMap(candidate => {
                    const key = normalizeInvoiceNumber(candidate);
                    return longestDigitGroup(key).length < 2
                        ? [candidate.trim(), key]
                        : [];
                });
                const matches = new Map<string, IssuedNumberMatch>();
                for (const item of this.invoices) {
                    const picked =
                        item.status !== 'cancelled' &&
                        (digits.some(group => item.number.includes(group)) ||
                            exact.includes(item.number));
                    const key = normalizeInvoiceNumber(item.number);
                    if (picked && wanted.has(key)) {
                        matches.set(`${item.number}|${item.providerInn}`, {
                            key,
                            number: item.number,
                            providerInn: item.providerInn,
                        });
                    }
                }
                return Promise.resolve([...matches.values()]);
            },
            findByNumbers: (
                _portalId: number,
                numbers: readonly string[],
                providerInn?: string | null,
            ) =>
                Promise.resolve(
                    this.invoices.filter(
                        item =>
                            numbers.includes(item.number) &&
                            (!providerInn || item.providerInn === providerInn),
                    ),
                ),
            findByNumber: (
                _portalId: number,
                number: string,
                providerInn?: string | null,
            ) =>
                Promise.resolve(
                    this.invoices.filter(
                        item =>
                            item.number === number &&
                            (!providerInn || item.providerInn === providerInn),
                    ),
                ),
            findOpenByClientInn: (_portalId: number, inn: string) =>
                Promise.resolve(
                    this.invoices.filter(
                        item =>
                            item.clientInn === inn &&
                            (item.status === 'issued' ||
                                item.status === 'partial'),
                    ),
                ),
            findActiveAllocationsByPayment: (
                _portalId: number,
                paymentId: string,
            ) =>
                Promise.resolve(
                    this.allocations.filter(
                        item =>
                            item.paymentId === paymentId && !item.releasedAt,
                    ),
                ),
            findById: (id: string) =>
                Promise.resolve(
                    this.invoices.find(item => item.id === id) ?? null,
                ),
            reallocate: (
                release: AllocationRelease | null,
                allocate: readonly InvoiceAllocationInput[],
            ) => Promise.resolve(this.reallocate(release, allocate)),
        } as unknown as KonstructorInvoiceService;
    }

    private reallocate(
        release: AllocationRelease | null,
        allocate: readonly InvoiceAllocationInput[],
    ): InvoicePaymentChange[] {
        this.beforeReallocate?.();
        // как репозиторий под замком строки: аннулированному счёту доли нет
        const cancelled = allocate.filter(
            entry => this.get(entry.invoiceId).status === 'cancelled',
        );
        if (cancelled.length) {
            throw new InvoiceCancelledError(
                cancelled.map(entry => entry.invoiceId),
            );
        }
        const released = this.allocations.filter(
            item =>
                !item.releasedAt &&
                ((release?.paymentId && item.paymentId === release.paymentId) ||
                    (release?.operationId &&
                        item.operationId === release.operationId)),
        );
        const touched = [
            ...new Set([
                ...released.map(item => item.invoiceId),
                ...allocate.map(item => item.invoiceId),
            ]),
        ];
        const before = touched.map(id => ({ ...this.get(id) }));
        const now = new Date('2026-12-13T10:00:00Z');
        released.forEach(item => {
            (item as { releasedAt: Date | null }).releasedAt = now;
        });
        for (const entry of allocate) {
            this.allocations.push({
                ...entry,
                id: `al-${++this.seq}`,
                createdAt: now,
                releasedAt: null,
            });
        }
        return before.map(previous => {
            const active = this.allocations.filter(
                item => item.invoiceId === previous.id && !item.releasedAt,
            );
            const paidSum =
                Math.round(
                    active.reduce((acc, item) => acc + item.sum, 0) * 100,
                ) / 100;
            const after: IssuedInvoice = {
                ...previous,
                status: resolveInvoicePaidStatus(
                    previous.status,
                    previous.sum,
                    paidSum,
                ),
                paidSum: paidSum > 0 ? paidSum : null,
                paidAt: paidSum > 0 ? now : null,
            };
            this.invoices = this.invoices.map(item =>
                item.id === after.id ? after : item,
            );
            return {
                before: previous,
                after,
                allocated: allocate
                    .filter(item => item.invoiceId === previous.id)
                    .reduce((acc, item) => acc + item.sum, 0),
                released: released
                    .filter(item => item.invoiceId === previous.id)
                    .reduce((acc, item) => acc + item.sum, 0),
            };
        });
    }
}

describe('extractInvoiceNumberCandidates', () => {
    it('номер из счетов 1С и из назначения платежа, без повторов', () => {
        expect(
            extractInvoiceNumberCandidates({
                invoices: [{ number: '112-551' }, { number: ' 112-552 ' }],
                purpose: 'Оплата по счетам № 112-551, №112-553; № 112-554.',
            }).map(candidate => candidate.number),
        ).toEqual(['112-551', '112-552', '112-553', '112-554']);
    });
});

describe('OnecPaymentMatchService', () => {
    let journal: FakeJournal;
    let records: Map<string, OnecPaymentRecord>;
    let payments: Record<string, jest.Mock>;
    let publisher: { publishChanges: jest.Mock; publishUnmatched: jest.Mock };
    let service: OnecPaymentMatchService;

    const run = async (payment: OnecPaymentRecord) => {
        records.set(payment.id, payment);
        await service.process(payment.id, 'april-garant.bitrix24.ru');
        const calls = payments.saveResult.mock.calls as Array<
            [
                string,
                {
                    state: string;
                    matchType: string | null;
                    invoiceId: string | null;
                },
            ]
        >;
        return calls.at(-1)?.[1] as {
            state: string;
            matchType: string | null;
            invoiceId: string | null;
        };
    };

    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            () => undefined,
        );
        journal = new FakeJournal();
        records = new Map();
        payments = {
            findById: jest.fn((id: string) =>
                Promise.resolve(records.get(id) ?? null),
            ),
            saveResult: jest.fn().mockResolvedValue(undefined),
            findMatchedPayment: jest.fn().mockResolvedValue(null),
        };
        publisher = {
            publishChanges: jest.fn((_record: unknown, changes: unknown[]) =>
                Promise.resolve(changes.length),
            ),
            publishUnmatched: jest.fn().mockResolvedValue(true),
        };
        service = new OnecPaymentMatchService(
            payments as unknown as OnecPaymentRepository,
            journal.service(),
            publisher as unknown as OnecInvoicePaymentPublisher,
        );
    });

    afterEach(() => jest.restoreAllMocks());

    it('номер и сумма совпали — счёт оплачен, событие в поток продаж', async () => {
        journal.add(invoice('v1', '112-6813', 50432));

        const result = await run(record());

        expect(result).toEqual(
            expect.objectContaining({
                state: ONEC_PAYMENT_STATE.matched,
                matchType: ONEC_MATCH_TYPE.number,
                invoiceId: 'v1',
            }),
        );
        expect(journal.get('v1').status).toBe('paid');
        expect(publisher.publishChanges).toHaveBeenCalledTimes(1);
    });

    it('счёт аннулирован между выбором и записью доли — доли нет, оплата спорная', async () => {
        journal.add(invoice('v1', '112-6813', 50432));
        journal.beforeReallocate = () => {
            journal.invoices = journal.invoices.map(item =>
                item.id === 'v1' ? { ...item, status: 'cancelled' } : item,
            );
        };

        const result = await run(record());

        expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
        expect(result.invoiceId).toBeNull();
        expect(journal.allocations).toEqual([]);
        expect(journal.get('v1').status).toBe('cancelled');
        expect(journal.get('v1').paidSum).toBeNull();
        expect(publisher.publishUnmatched).toHaveBeenCalledTimes(1);
    });

    it('перепроведение платежа: счёт аннулирован между выбором и записью — прежние доли сняты, оплата спорная', async () => {
        journal.add(invoice('v1', '112-6813', 50432));
        // первое проведение платежа кладёт долю на v1
        await run(record());
        expect(journal.get('v1').status).toBe('paid');

        journal.beforeReallocate = () => {
            journal.invoices = journal.invoices.map(item =>
                item.id === 'v1' ? { ...item, status: 'cancelled' } : item,
            );
        };
        const result = await run(record({ id: 'op-2' }));

        expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
        // прежняя доля снята, новой нет
        expect(journal.allocations.filter(item => !item.releasedAt)).toEqual(
            [],
        );
        expect(journal.get('v1').paidSum).toBeNull();
    });

    it('одна оплата на два счёта, один аннулирован — второй доли не получает, оплата спорная', async () => {
        journal.add(invoice('va', '112-1', 100), invoice('vb', '112-2', 200));
        journal.beforeReallocate = () => {
            journal.invoices = journal.invoices.map(item =>
                item.id === 'vb' ? { ...item, status: 'cancelled' } : item,
            );
        };

        const result = await run(
            record({
                sum: 300,
                invoices: [
                    { number: '112-1', sum: 100, date: null },
                    { number: '112-2', sum: 200, date: null },
                ],
            }),
        );

        expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
        expect(journal.allocations).toEqual([]);
        expect(journal.get('va').status).toBe('issued');
        expect(journal.get('va').paidSum).toBeNull();
    });

    it('счёт аннулирован между выбором и записью доли (поиск по ИНН и сумме) — тоже спорная', async () => {
        journal.add(invoice('v1', '999', 50432, { clientInn: '7707083893' }));
        journal.beforeReallocate = () => {
            journal.invoices = journal.invoices.map(item => ({
                ...item,
                status: 'cancelled' as const,
            }));
        };

        const result = await run(
            record({
                invoices: [],
                purpose: 'Оплата без номера',
                inn: '7707083893',
            }),
        );

        expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
        expect(journal.allocations).toEqual([]);
    });

    it('под номером две версии — выбирается та, чей остаток равен сумме', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432, { supersededAt: new Date() }),
            invoice('v2', '112-6813', 39292, {
                version: 2,
                complectTitle: 'Гарант-Бухгалтер',
            }),
        );

        await run(
            record({
                invoices: [{ number: '112-6813', sum: 39292 }],
                sum: 39292,
            }),
        );

        expect(journal.get('v2').status).toBe('paid');
        expect(journal.get('v1').status).toBe('issued');
    });

    it('две версии с той же суммой — спор, долей нет, кандидаты в сделку', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432),
            invoice('v2', '112-6813', 50432, { version: 2 }),
        );

        const result = await run(record());

        expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
        expect(journal.allocations).toHaveLength(0);
        expect(publisher.publishUnmatched).toHaveBeenCalledWith(
            expect.anything(),
            expect.arrayContaining([
                expect.objectContaining({ id: 'v1' }),
                expect.objectContaining({ id: 'v2' }),
            ]),
            expect.stringContaining('совпала с 2 версиями'),
            'april-garant.bitrix24.ru',
        );
    });

    it('равные суммы, дата счёта 1С совпала с датой выдачи одной версии — она', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432, {
                issuedAt: new Date('2026-12-10T00:00:00Z'),
            }),
            invoice('v2', '112-6813', 50432, { version: 2 }),
        );

        await run(
            record({
                invoices: [
                    { number: '112-6813', sum: 50432, date: '2026-12-10' },
                ],
            }),
        );

        expect(journal.get('v1').status).toBe('paid');
        expect(journal.get('v2').status).toBe('issued');
    });

    it('частичные оплаты копятся, отмена одной снимает только её долю', async () => {
        journal.add(invoice('v1', '112-6813', 50432));

        await run(
            record({
                id: 'op-1',
                paymentId: 'guid-A',
                sum: 20000,
                invoices: [{ number: '112-6813', sum: 20000 }],
            }),
        );
        expect(journal.get('v1').status).toBe('partial');
        expect(journal.get('v1').paidSum).toBe(20000);

        await run(
            record({
                id: 'op-2',
                paymentId: 'guid-B',
                sum: 30432,
                invoices: [{ number: '112-6813', sum: 30432 }],
            }),
        );
        expect(journal.get('v1').status).toBe('paid');
        expect(journal.get('v1').paidSum).toBe(50432);

        await run(
            record({
                id: 'op-3',
                paymentId: 'guid-A',
                status: ONEC_PAYMENT_STATUS.cancelled,
            }),
        );
        expect(journal.get('v1').status).toBe('partial');
        expect(journal.get('v1').paidSum).toBe(30432);
    });

    it('переплата единственной версии — счёт оплачен', async () => {
        journal.add(invoice('v1', '112-6813', 50432));

        const result = await run(
            record({
                sum: 60000,
                invoices: [{ number: '112-6813', sum: 60000 }],
            }),
        );

        expect(result.state).toBe(ONEC_PAYMENT_STATE.matched);
        expect(journal.get('v1').status).toBe('paid');
        expect(journal.get('v1').paidSum).toBe(60000);
    });

    it('исправленный документ: прежние доли снимаются, платёж раскладывается заново', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432),
            invoice('v2', '112-6814', 39292),
        );
        await run(record());
        expect(journal.get('v1').status).toBe('paid');

        // бухгалтер перепривязал поступление к другому счёту и перепровёл
        await run(
            record({
                sum: 39292,
                invoices: [{ number: '112-6814', sum: 39292 }],
            }),
        );

        expect(journal.get('v1').status).toBe('issued');
        expect(journal.get('v2').status).toBe('paid');
    });

    it('стресс-сценарий 13.12: оплата → отмена → новая версия номера → повтор оплаты тем же GUID', async () => {
        journal.add(invoice('v1', '112-6813', 50432));
        await run(record({ id: 'op-paid' }));
        expect(journal.get('v1').status).toBe('paid');

        await run(
            record({ id: 'op-cancel', status: ONEC_PAYMENT_STATUS.cancelled }),
        );
        expect(journal.get('v1').status).toBe('issued');

        // менеджер пересобрал под тем же номером другой комплект
        journal.invoices = journal.invoices.map(item => ({
            ...item,
            supersededAt: new Date(),
        }));
        journal.add(
            invoice('v2', '112-6813', 39292, {
                version: 2,
                complectTitle: 'Гарант-Бухгалтер',
            }),
        );

        // 1С перепровела тот же документ: операция открыта заново, сумма 50 432
        await run(record({ id: 'op-paid' }));

        // клиент платил по первому PDF: деньги на версию с той же суммой
        expect(journal.get('v1').status).toBe('paid');
        expect(journal.get('v2').status).toBe('issued');
    });

    it('номера нет — ИНН и сумма среди открытых, ровно один', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432),
            invoice('v2', '112-7000', 10000),
        );

        const result = await run(
            record({ invoices: [], purpose: 'Оплата за услуги' }),
        );

        expect(result.matchType).toBe(ONEC_MATCH_TYPE.innSum);
        expect(journal.get('v1').status).toBe('paid');
    });

    it('несколько номеров в назначении без сумм — раскладка по остаткам, если сходится', async () => {
        journal.add(
            invoice('v1', '112-6813', 30000),
            invoice('v2', '112-7000', 20432),
        );

        const result = await run(
            record({
                invoices: [],
                purpose: 'Оплата по счетам № 112-6813, № 112-7000',
            }),
        );

        expect(result.state).toBe(ONEC_PAYMENT_STATE.matched);
        expect(journal.get('v1').status).toBe('paid');
        expect(journal.get('v2').status).toBe('paid');
    });

    it('у версии другой ИНН клиента — она отбрасывается, счёт не найден', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432, { clientInn: '1111111111' }),
        );

        const result = await run(record());

        expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
        expect(journal.get('v1').status).toBe('issued');
    });

    it('ручная привязка — resolved, доли на выбранную версию', async () => {
        journal.add(
            invoice('v1', '112-6813', 50432),
            invoice('v2', '112-6813', 50432, { version: 2 }),
        );
        const payment = record();
        records.set(payment.id, payment);

        await service.resolveManually(payment.id, [{ invoiceId: 'v2' }], null);

        expect(payments.saveResult).toHaveBeenCalledWith(
            payment.id,
            expect.objectContaining({
                state: ONEC_PAYMENT_STATE.resolved,
                matchType: ONEC_MATCH_TYPE.manual,
                invoiceId: 'v2',
            }),
        );
        expect(journal.get('v2').status).toBe('paid');

        await service.releaseManually(payment.id, null);
        expect(journal.get('v2').status).toBe('issued');
    });

    describe('номер в назначении платежа', () => {
        const byPurpose = (
            purpose: string,
            patch: Partial<OnecPaymentRecord> = {},
        ) => record({ invoices: [], purpose, ...patch });

        it.each([
            'Оплата по счёту № Г1-15 от 01.12.2026',
            'по сч.Г1-15',
            'счет Г1-15',
            'Г1-15 оплата за услуги',
            'Оплата по счету № г1 - 15, НДС не облагается',
        ])('«%s» — счёт Г1-15 найден по номеру', async purpose => {
            journal.add(invoice('v1', 'Г1-15', 50432));

            const result = await run(byPurpose(purpose));

            expect(result).toEqual(
                expect.objectContaining({
                    state: ONEC_PAYMENT_STATE.matched,
                    matchType: ONEC_MATCH_TYPE.number,
                    invoiceId: 'v1',
                }),
            );
            expect(journal.get('v1').status).toBe('paid');
            // кандидаты сверены с журналом одним обращением
            expect(journal.matchCalls).toBe(1);
        });

        it('номер с НДС в назначении: сумма НДС за номер не принимается, даже если такой номер выдан', async () => {
            journal.add(
                invoice('v1', '1012-5922', 64814.4),
                invoice('v2', '10802-40', 64814.4),
            );

            const result = await run(
                byPurpose(
                    'Оплата по счету №1012-5922 от 22.12.2026, в т.ч. НДС 20% 10802-40',
                    { sum: 64814.4 },
                ),
            );

            expect(result.invoiceId).toBe('v1');
            expect(journal.get('v2').status).toBe('issued');
        });

        it('«№ 312-8918.» с точкой в конце', async () => {
            journal.add(invoice('v1', '312-8918', 50432));

            const result = await run(byPurpose('Оплата по счету № 312-8918.'));

            expect(result.invoiceId).toBe('v1');
        });

        it('латиница в назначении, кириллица в журнале', async () => {
            journal.add(invoice('v1', 'СТ-15', 50432));

            const result = await run(byPurpose('Оплата по сч. CT-15'));

            expect(result.invoiceId).toBe('v1');
            expect(journal.get('v1').status).toBe('paid');
        });

        it('номер не из журнала не мешает: счёт найден по ИНН и сумме', async () => {
            journal.add(invoice('v1', '112-6813', 50432));

            const result = await run(
                byPurpose('Оплата по счету № 999-1 от 01.12.2026'),
            );

            expect(result.state).toBe(ONEC_PAYMENT_STATE.matched);
            expect(result.matchType).toBe(ONEC_MATCH_TYPE.innSum);
            expect(journal.get('v1').status).toBe('paid');
        });

        it('оплата третьим лицом: счёт найден по номеру, ИНН клиента другой — спор, на другой счёт плательщика не ложится', async () => {
            journal.add(
                invoice('other', 'Г1-15', 50432, { clientInn: '1111111111' }),
                invoice('v1', '112-6813', 50432),
            );

            const result = await run(byPurpose('Оплата по счету № Г1-15'));

            expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
            expect(journal.allocations).toEqual([]);
            expect(journal.get('other').status).toBe('issued');
            expect(journal.get('v1').status).toBe('issued');
            // к человеку: в сделку уходит «спорная оплата» с этим счётом
            expect(publisher.publishUnmatched).toHaveBeenCalledWith(
                expect.anything(),
                [expect.objectContaining({ id: 'other' })],
                expect.stringContaining('клиенту с другим ИНН'),
                'april-garant.bitrix24.ru',
            );
        });

        it('номер другого документа находит счёт, если выше ничего нет: «по договору № Г3-15»', async () => {
            journal.add(
                invoice('v1', 'Г3-15', 50432),
                invoice('other', '112-7000', 50432),
            );

            const result = await run(byPurpose('Оплата по договору № Г3-15'));

            expect(result.matchType).toBe(ONEC_MATCH_TYPE.number);
            expect(result.invoiceId).toBe('v1');
        });

        it('организация-получатель первой: номер у её счёта, а не у счёта другой организации', async () => {
            journal.add(
                invoice('ours', 'Г1-15', 50432, { providerInn: '2629006843' }),
                invoice('theirs', 'Г2-15', 50432, {
                    providerInn: '7700000000',
                }),
            );

            const result = await run(
                byPurpose('Г1-15 оплата по счету № Г2-15', {
                    orgInn: '2629006843',
                }),
            );

            expect(result.invoiceId).toBe('ours');
            expect(journal.get('theirs').status).toBe('issued');
        });

        it('короткий номер за признаком («№ 7») находится точным совпадением', async () => {
            journal.add(
                invoice('v7', '7', 50432),
                invoice('other', '112-7000', 50432),
            );

            const result = await run(byPurpose('Оплата по счету № 7'));

            expect(result.invoiceId).toBe('v7');
        });

        it('в расшифровке номера 1С, наш номер в назначении: счёт найден по назначению', async () => {
            journal.add(invoice('v1', 'Г1-15', 50432));

            const result = await run(
                record({
                    invoices: [{ number: 'БП00-000123', sum: 50432 }],
                    purpose: 'Оплата по счёту № Г1-15',
                }),
            );

            expect(result.matchType).toBe(ONEC_MATCH_TYPE.number);
            expect(result.invoiceId).toBe('v1');
        });

        it.each([
            ['15/12', 'Оплата по счету № 15/12'],
            ['2026-15', 'Оплата по счёту 2026-15 за услуги'],
            ['01.12.2026', 'Оплата по счету № 01.12.2026 за услуги'],
        ])(
            'ручной номер «%s» за признаком: выдан — найден по номеру',
            async (number, purpose) => {
                // второй счёт клиента на ту же сумму: по ИНН и сумме гадать нельзя
                journal.add(
                    invoice('manual', number, 50432),
                    invoice('other', '112-7000', 50432),
                );

                const result = await run(byPurpose(purpose));

                expect(result).toEqual(
                    expect.objectContaining({
                        state: ONEC_PAYMENT_STATE.matched,
                        matchType: ONEC_MATCH_TYPE.number,
                        invoiceId: 'manual',
                    }),
                );
                expect(journal.get('other').status).toBe('issued');
            },
        );

        it('номер-дата без признака не номер, даже если такой номер выдан', async () => {
            journal.add(
                invoice('manual', '01.12.2026', 50432),
                invoice('other', '112-7000', 50432),
            );

            const result = await run(byPurpose('Оплата 01.12.2026 за услуги'));

            expect(result.state).toBe(ONEC_PAYMENT_STATE.unmatched);
            expect(journal.get('manual').status).toBe('issued');
        });
    });
});
