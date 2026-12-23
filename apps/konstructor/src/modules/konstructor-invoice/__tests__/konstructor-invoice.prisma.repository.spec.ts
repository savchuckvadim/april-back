// репозиторий берёт конвертеры из бареля @lib/shared, а он тянет декораторы class-validator
import 'reflect-metadata';
import { Prisma, KonstructorInvoice } from 'generated/prisma';
import { PrismaService } from '@lib/core';
import { InvoiceCancelledError } from '../lib/invoice-cancelled.error';
import { KonstructorInvoicePrismaRepository } from '../repositories/konstructor-invoice.prisma.repository';
import {
    INVOICE_ACTION_DENIAL,
    INVOICE_STATUS,
    IssuedInvoiceInput,
    JOURNAL_WRITE_OUTCOME,
} from '../type/konstructor-invoice.type';

const ID = 'c0ffee00-0000-4000-8000-000000000001';

const row = (patch: Partial<KonstructorInvoice> = {}): KonstructorInvoice =>
    ({
        id: ID,
        createdAt: new Date('2026-12-05T09:00:00Z'),
        updatedAt: new Date('2026-12-05T09:00:00Z'),
        portalId: BigInt(1),
        domain: 'gsr.bitrix24.ru',
        dealId: 220625,
        variantSmartId: 512,
        userId: 1,
        managerUserId: null,
        providerRqId: BigInt(15),
        providerName: 'ООО фирма «Апрель»',
        providerInn: '2626006843',
        number: '112-551',
        fingerprint: 'f'.repeat(64),
        version: 1,
        supersededAt: null,
        issuedAt: new Date('2026-12-05T00:00:00Z'),
        clientInn: '7707083893',
        clientName: 'ООО «Ромашка»',
        clientType: 'org',
        sum: new Prisma.Decimal('45000.00'),
        setKind: 'general',
        setIndex: 0,
        complectCode: 'office',
        complectTitle: 'Офис',
        contractType: 'Интернет',
        supplyTitle: 'Интернет 3 ОД',
        rows: [{ name: 'ГАРАНТ-Офис', quantity: 1, sum: 45000 }],
        snapshot: null,
        fileUrl: null,
        diskFileId: null,
        status: INVOICE_STATUS.issued,
        paidAt: null,
        paidSum: null,
        cancelledAt: null,
        cancelledByUserId: null,
        ...patch,
    }) as unknown as KonstructorInvoice;

const input = (
    patch: Partial<IssuedInvoiceInput> = {},
): IssuedInvoiceInput & { fingerprint: string } => ({
    portalId: 1,
    domain: 'gsr.bitrix24.ru',
    dealId: 220625,
    providerRqId: 15,
    number: '112-551',
    issuedAt: new Date('2026-12-05T00:00:00Z'),
    sum: 45000,
    fingerprint: 'f'.repeat(64),
    ...patch,
});

/** Опции первой интерактивной транзакции (второй аргумент `$transaction`). */
const txOptions = (prisma: { $transaction: jest.Mock }): unknown =>
    (prisma.$transaction.mock.calls as unknown[][])[0][1];

const makePrisma = () => {
    const prisma = {
        konstructorInvoice: {
            findMany: jest.fn(),
            groupBy: jest.fn().mockResolvedValue([]),
            count: jest.fn().mockResolvedValue(0),
            findUnique: jest.fn(),
            findFirst: jest.fn().mockResolvedValue(null),
            update: jest.fn(),
            updateMany: jest.fn(),
            create: jest.fn(),
            delete: jest.fn(),
        },
        onecPaymentAllocation: {
            count: jest.fn().mockResolvedValue(0),
            findMany: jest.fn().mockResolvedValue([]),
            createMany: jest.fn(),
            updateMany: jest.fn(),
        },
        onecPayment: {
            count: jest.fn().mockResolvedValue(0),
            findMany: jest.fn().mockResolvedValue([]),
        },
        $queryRaw: jest.fn().mockResolvedValue([]),
        $transaction: jest.fn(),
    };
    // транзакция выполняется на тех же моках
    prisma.$transaction.mockImplementation((fn: (tx: unknown) => unknown) =>
        fn(prisma),
    );
    return prisma;
};

describe('KonstructorInvoicePrismaRepository', () => {
    let prisma: ReturnType<typeof makePrisma>;
    let repository: KonstructorInvoicePrismaRepository;

    beforeEach(() => {
        prisma = makePrisma();
        repository = new KonstructorInvoicePrismaRepository(
            prisma as unknown as PrismaService,
        );
    });

    describe('номера выданных счетов для сверки оплат 1С', () => {
        it('один запрос GROUP BY номер и ИНН организации: портал, без аннулированных, подстрока цифр или точное значение', async () => {
            prisma.konstructorInvoice.groupBy.mockResolvedValue([
                { number: 'Г1-15', providerInn: '2629006843' },
                { number: '7', providerInn: null },
            ]);

            const rows = await repository.findIssuedNumbers(1, {
                digits: ['15', '6813'],
                exact: ['7'],
            });

            expect(rows).toEqual([
                { number: 'Г1-15', providerInn: '2629006843' },
                { number: '7', providerInn: null },
            ]);
            expect(prisma.konstructorInvoice.groupBy).toHaveBeenCalledTimes(1);
            expect(prisma.konstructorInvoice.findMany).not.toHaveBeenCalled();
            const [[args]] = prisma.konstructorInvoice.groupBy.mock
                .calls as Array<
                [{ by: string[]; where: Record<string, unknown> }]
            >;
            expect(args.by).toEqual(['number', 'providerInn']);
            // ИНН клиента не сужает: оплата третьим лицом разбирается дальше
            expect(args.where).toEqual({
                portalId: BigInt(1),
                status: { not: INVOICE_STATUS.cancelled },
                OR: [
                    { number: { contains: '15' } },
                    { number: { contains: '6813' } },
                    { number: { in: ['7'] } },
                ],
            });
        });

        it('отбирать нечем — запроса нет', async () => {
            await expect(
                repository.findIssuedNumbers(1, { digits: [], exact: [] }),
            ).resolves.toEqual([]);
            expect(prisma.konstructorInvoice.groupBy).not.toHaveBeenCalled();
        });

        it('счета по нескольким номерам одним запросом, с поставщиком и без', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([row()]);

            await repository.findByNumbers(1, ['СТ-15', 'CT-15', 'СТ-15']);
            await repository.findByNumbers(1, ['СТ-15'], '2626006843');
            await expect(repository.findByNumbers(1, [])).resolves.toEqual([]);

            const calls = prisma.konstructorInvoice.findMany.mock
                .calls as Array<[{ where: Record<string, unknown> }]>;
            expect(calls).toHaveLength(2);
            expect(calls[0][0].where).toEqual({
                portalId: BigInt(1),
                number: { in: ['СТ-15', 'CT-15'] },
            });
            expect(calls[1][0].where).toEqual({
                portalId: BigInt(1),
                number: { in: ['СТ-15'] },
                providerInn: '2626006843',
            });
        });
    });

    describe('номер уже выдан по другой сделке', () => {
        it('другой состав: новая строка, версии другой сделки заменёнными не помечаются, исход conflict', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                row({ dealId: 111111 }),
            ]);
            prisma.konstructorInvoice.create.mockResolvedValue(
                row({ id: 'new', version: 2, fingerprint: 'e'.repeat(64) }),
            );

            const result = await repository.saveIssued(
                input({ fingerprint: 'e'.repeat(64) }),
            );

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.conflict);
            expect(prisma.konstructorInvoice.create).toHaveBeenCalledTimes(1);
            expect(prisma.konstructorInvoice.updateMany).not.toHaveBeenCalled();
        });

        it('другой состав, есть версии и своей сделки: заменёнными помечаются только свои', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                row({ id: 'own', version: 2 }),
                row({
                    id: 'other',
                    dealId: 111111,
                    fingerprint: 'd'.repeat(64),
                }),
            ]);
            prisma.konstructorInvoice.create.mockResolvedValue(
                row({ id: 'new', version: 3, fingerprint: 'e'.repeat(64) }),
            );
            prisma.konstructorInvoice.updateMany.mockResolvedValue({
                count: 1,
            });

            const result = await repository.saveIssued(
                input({ fingerprint: 'e'.repeat(64) }),
            );

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.conflict);
            const [[args]] = prisma.konstructorInvoice.updateMany.mock
                .calls as Array<[{ where: Record<string, unknown> }]>;
            expect(args.where).toEqual(
                expect.objectContaining({ dealId: 220625, supersededAt: null }),
            );
        });

        it('тот же состав у другой сделки: строка не переносится, исход taken', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                row({ dealId: 111111 }),
            ]);

            const result = await repository.saveIssued(input());

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.taken);
            expect(result.invoice.dealId).toBe(111111);
            expect(prisma.konstructorInvoice.updateMany).not.toHaveBeenCalled();
            expect(prisma.konstructorInvoice.create).not.toHaveBeenCalled();
        });
    });

    describe('счета сделки', () => {
        it('фильтр по сделке и варианту, свежие первыми, один запрос', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([row()]);

            const found = await repository.findByDeal(1, 220625, 512);

            expect(found).toHaveLength(1);
            expect(prisma.konstructorInvoice.findMany).toHaveBeenCalledTimes(1);
            const [[args]] = prisma.konstructorInvoice.findMany.mock
                .calls as Array<
                [{ where: Record<string, unknown>; orderBy: unknown }]
            >;
            expect(args.where).toEqual({
                portalId: BigInt(1),
                dealId: 220625,
                variantSmartId: 512,
            });
            expect(args.orderBy).toEqual([
                { issuedAt: 'desc' },
                { createdAt: 'desc' },
                { version: 'desc' },
            ]);
        });

        it('вариант не задан — счета всей сделки', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([]);

            await repository.findByDeal(1, 220625);

            const [[args]] = prisma.konstructorInvoice.findMany.mock
                .calls as Array<[{ where: Record<string, unknown> }]>;
            expect(args.where).not.toHaveProperty('variantSmartId');
        });

        it('фильтр списка портала понимает variantSmartId', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([]);

            await repository.list(
                1,
                { variantSmartId: 9 },
                { page: 1, pageSize: 10, skip: 0, take: 10 },
            );

            const [[args]] = prisma.konstructorInvoice.findMany.mock
                .calls as Array<[{ where: Record<string, unknown> }]>;
            expect(args.where).toMatchObject({ variantSmartId: 9 });
        });

        it('следы оплат по всем счетам: активные доли и история, фиксированное число запросов', async () => {
            prisma.onecPaymentAllocation.findMany.mockResolvedValue([
                { invoiceId: 'b', releasedAt: null },
                { invoiceId: 'c', releasedAt: new Date() },
            ]);
            prisma.onecPayment.findMany.mockResolvedValue([
                { invoiceId: 'd' },
                { invoiceId: null },
            ]);

            const footprint = await repository.findPaymentFootprint([
                'a',
                'b',
                'c',
                'd',
            ]);

            expect(footprint.active).toEqual(new Set(['b']));
            expect(footprint.history).toEqual(new Set(['b', 'c', 'd']));
            expect(prisma.onecPaymentAllocation.findMany).toHaveBeenCalledTimes(
                1,
            );
            expect(prisma.onecPayment.findMany).toHaveBeenCalledTimes(1);
        });

        it('пустой список счетов — запросов нет', async () => {
            await expect(repository.findPaymentFootprint([])).resolves.toEqual({
                active: new Set(),
                history: new Set(),
            });
            expect(
                prisma.onecPaymentAllocation.findMany,
            ).not.toHaveBeenCalled();
            expect(prisma.onecPayment.findMany).not.toHaveBeenCalled();
        });
    });

    describe('менеджер счёта', () => {
        it('новый номер: менеджер из подписи пишется рядом с тем, кто выставил', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([]);
            prisma.konstructorInvoice.create.mockResolvedValue(
                row({ managerUserId: 501 }),
            );

            const result = await repository.saveIssued(
                input({ userId: 7, managerUserId: 501 }),
            );

            const [[args]] = prisma.konstructorInvoice.create.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).toMatchObject({
                userId: 7,
                managerUserId: 501,
            });
            expect(result.invoice.managerUserId).toBe(501);
        });

        it('менеджер не пришёл: в колонке null', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([]);
            prisma.konstructorInvoice.create.mockResolvedValue(row());

            await repository.saveIssued(input({ userId: 7 }));

            const [[args]] = prisma.konstructorInvoice.create.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).toMatchObject({
                userId: 7,
                managerUserId: null,
            });
        });

        it('повтор того же состава обновляет менеджера вместе со снимком', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([row()]);
            prisma.konstructorInvoice.updateMany.mockResolvedValue({
                count: 1,
            });
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());

            await repository.saveIssued(input({ managerUserId: 501 }));

            const [[args]] = prisma.konstructorInvoice.updateMany.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).toMatchObject({ managerUserId: 501 });
        });
    });

    describe('запись нового счёта', () => {
        it('сумма и суммы строк пишутся до копеек, половина копейки — вверх', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([]);
            prisma.konstructorInvoice.create.mockResolvedValue(row());

            await repository.saveIssued(
                input({
                    sum: 64814.399999999994,
                    rows: [
                        { name: 'ГАРАНТ-Офис', quantity: 1, sum: 43209.6 },
                        { name: 'LT', quantity: 1, sum: 1.005 },
                    ],
                }),
            );

            const [[args]] = prisma.konstructorInvoice.create.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data.sum).toBe(64814.4);
            expect(args.data.rows).toEqual([
                { name: 'ГАРАНТ-Офис', quantity: 1, sum: 43209.6 },
                { name: 'LT', quantity: 1, sum: 1.01 },
            ]);
        });
    });

    describe('повторная выдача того же состава', () => {
        const cancelledRow = () =>
            row({
                status: INVOICE_STATUS.cancelled,
                cancelledAt: new Date('2026-12-10T00:00:00Z'),
                cancelledByUserId: 447,
            });

        it('аннулированный счёт возвращается в работу условным updateMany, след аннулирования очищен', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                cancelledRow(),
            ]);
            prisma.konstructorInvoice.updateMany.mockResolvedValue({
                count: 1,
            });
            prisma.konstructorInvoice.findUnique.mockResolvedValue(
                row({ status: INVOICE_STATUS.issued }),
            );

            const result = await repository.saveIssued(
                input({ diskFileId: 9001 }),
            );

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.restored);
            const [[args]] = prisma.konstructorInvoice.updateMany.mock
                .calls as Array<
                [
                    {
                        where: Record<string, unknown>;
                        data: Record<string, unknown>;
                    },
                ]
            >;
            expect(args.where).toEqual({
                id: ID,
                status: INVOICE_STATUS.cancelled,
            });
            expect(args.data).toMatchObject({
                status: INVOICE_STATUS.issued,
                cancelledAt: null,
                cancelledByUserId: null,
                diskFileId: BigInt(9001),
            });
        });

        it('выданный счёт статус не трогает', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([row()]);
            prisma.konstructorInvoice.updateMany.mockResolvedValue({
                count: 1,
            });
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());

            const result = await repository.saveIssued(input());

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.same);
            const [[args]] = prisma.konstructorInvoice.updateMany.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).not.toHaveProperty('status');
        });

        it('Диск файл не принял — известный id файла не затирается null', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([row()]);
            prisma.konstructorInvoice.updateMany.mockResolvedValue({
                count: 1,
            });
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());

            await repository.saveIssued(input({ diskFileId: null }));

            const [[args]] = prisma.konstructorInvoice.updateMany.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).not.toHaveProperty('diskFileId');
        });

        it('аннулированную строку удалили между чтением и записью — создаётся новая версия, строка журнала есть', async () => {
            // первое чтение версий видит аннулированную строку, второе уже нет
            prisma.konstructorInvoice.findMany
                .mockResolvedValueOnce([cancelledRow()])
                .mockResolvedValueOnce([]);
            prisma.konstructorInvoice.updateMany.mockResolvedValue({
                count: 0,
            });
            prisma.konstructorInvoice.findUnique.mockResolvedValue(null);
            prisma.konstructorInvoice.create.mockResolvedValue(row());

            const result = await repository.saveIssued(input());

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.created);
            expect(prisma.konstructorInvoice.create).toHaveBeenCalledTimes(1);
        });

        it('строку вернули в работу параллельно (статус уже не cancelled) — обычное обновление, не потеря', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                cancelledRow(),
            ]);
            prisma.konstructorInvoice.updateMany
                .mockResolvedValueOnce({ count: 0 })
                .mockResolvedValueOnce({ count: 1 });
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());

            const result = await repository.saveIssued(input());

            expect(result.outcome).toBe(JOURNAL_WRITE_OUTCOME.same);
            expect(prisma.konstructorInvoice.create).not.toHaveBeenCalled();
        });
    });

    describe('аннулирование', () => {
        it('неоплаченный: статус, время и автор', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());
            prisma.konstructorInvoice.update.mockImplementation(
                ({ data }: { data: Partial<KonstructorInvoice> }) =>
                    Promise.resolve(row(data)),
            );

            const result = await repository.cancel(ID, 447);

            expect(result.ok).toBe(true);
            const [[args]] = prisma.konstructorInvoice.update.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).toMatchObject({
                status: INVOICE_STATUS.cancelled,
                cancelledByUserId: 447,
                paidAt: null,
                paidSum: null,
            });
            expect(args.data.cancelledAt).toBeInstanceOf(Date);
        });

        it('активные доли платежей: отказ, строка не меняется', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());
            prisma.onecPaymentAllocation.count.mockResolvedValue(1);

            const result = await repository.cancel(ID, 447);

            expect(result).toMatchObject({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.hasPayments,
            });
            expect(prisma.konstructorInvoice.update).not.toHaveBeenCalled();
        });

        it.each([INVOICE_STATUS.paid, INVOICE_STATUS.partial])(
            'статус %s: отказ',
            async status => {
                prisma.konstructorInvoice.findUnique.mockResolvedValue(
                    row({ status }),
                );

                const result = await repository.cancel(ID, 447);

                expect(result).toMatchObject({
                    ok: false,
                    denial: INVOICE_ACTION_DENIAL.hasPayments,
                });
                expect(prisma.konstructorInvoice.update).not.toHaveBeenCalled();
            },
        );

        it('счёта нет: not_found', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(null);

            await expect(repository.cancel(ID, 447)).resolves.toEqual({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notFound,
            });
        });
    });

    describe('блокировка строки счёта', () => {
        /** Порядок вызовов моков: блокировка обязана идти раньше чтения и записи. */
        const order = (prisma: ReturnType<typeof makePrisma>) => {
            const calls: string[] = [];
            prisma.$queryRaw.mockImplementation(() => {
                calls.push('lock');
                return Promise.resolve([]);
            });
            prisma.konstructorInvoice.findMany.mockImplementation(() => {
                calls.push('read');
                return Promise.resolve([]);
            });
            prisma.konstructorInvoice.findUnique.mockImplementation(() => {
                calls.push('read');
                return Promise.resolve(
                    row({ status: INVOICE_STATUS.cancelled }),
                );
            });
            return calls;
        };

        it('cancel и remove берут FOR UPDATE до проверок', async () => {
            const calls = order(prisma);

            await repository.cancel(ID, 1);
            await repository.remove(ID);

            expect(calls.filter(call => call === 'lock')).toHaveLength(2);
            expect(calls.indexOf('lock')).toBeLessThan(calls.indexOf('read'));
            const [strings] = prisma.$queryRaw.mock.calls[0] as [string[]];
            expect(strings.join('?')).toContain('FOR UPDATE');
        });

        it('боевой вызов reallocate({ paymentId }): замок раньше чтения статусов, транзакция под READ COMMITTED', async () => {
            const calls = order(prisma);
            // обычное чтение снятых долей идёт первым, как в бою
            let firstRead = true;
            prisma.onecPaymentAllocation.findMany.mockImplementation(() => {
                if (!firstRead) return Promise.resolve([]);
                firstRead = false;
                calls.splice(0, calls.length);
                calls.push('read-released');
                return Promise.resolve([
                    {
                        id: 'al',
                        invoiceId: ID,
                        sum: new Prisma.Decimal(1),
                        paymentDate: null,
                        createdAt: null,
                    },
                ]);
            });
            prisma.konstructorInvoice.findMany.mockImplementation(() => {
                calls.push('read');
                return Promise.resolve([row()]);
            });
            prisma.konstructorInvoice.update.mockResolvedValue(row());

            await repository.reallocate({ paymentId: 'pay' }, [
                {
                    portalId: 1,
                    operationId: 'op',
                    paymentId: 'pay',
                    invoiceId: ID,
                    sum: 45000,
                    paymentDate: null,
                },
            ]);

            expect(calls.indexOf('lock')).toBeGreaterThan(-1);
            expect(calls.indexOf('lock')).toBeLessThan(calls.indexOf('read'));
            expect(txOptions(prisma)).toEqual({
                isolationLevel: Prisma.TransactionIsolationLevel.ReadCommitted,
            });
        });

        it.each(['cancel', 'restore', 'remove'] as const)(
            '%s: транзакция под READ COMMITTED',
            async method => {
                prisma.konstructorInvoice.findUnique.mockResolvedValue(null);

                if (method === 'cancel') await repository.cancel(ID, 1);
                else await repository[method](ID);

                expect(txOptions(prisma)).toEqual({
                    isolationLevel:
                        Prisma.TransactionIsolationLevel.ReadCommitted,
                });
            },
        );

        it('счёт аннулирован между выбором и записью доли: доля не пишется, раскладка откатывается', async () => {
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                row({ status: INVOICE_STATUS.cancelled }),
            ]);

            await expect(
                repository.reallocate(null, [
                    {
                        portalId: 1,
                        operationId: 'op',
                        paymentId: 'pay',
                        invoiceId: ID,
                        sum: 45000,
                        paymentDate: null,
                    },
                ]),
            ).rejects.toBeInstanceOf(InvoiceCancelledError);
            expect(
                prisma.onecPaymentAllocation.createMany,
            ).not.toHaveBeenCalled();
            expect(prisma.konstructorInvoice.update).not.toHaveBeenCalled();
        });

        it('снятие долей аннулированного счёта (отмена платежа) не блокируется', async () => {
            prisma.onecPaymentAllocation.findMany.mockImplementation(
                (args: { where: { releasedAt?: null; paymentId?: string } }) =>
                    Promise.resolve(
                        args.where.paymentId
                            ? [
                                  {
                                      id: 'al',
                                      invoiceId: ID,
                                      sum: new Prisma.Decimal(1),
                                  },
                              ]
                            : [],
                    ),
            );
            prisma.konstructorInvoice.findMany.mockResolvedValue([
                row({ status: INVOICE_STATUS.cancelled }),
            ]);
            prisma.konstructorInvoice.update.mockResolvedValue(row());

            await expect(
                repository.reallocate({ paymentId: 'pay' }, []),
            ).resolves.toHaveLength(1);
        });
    });

    describe('возврат', () => {
        it('аннулированный возвращается в issued, cancelled_* очищены', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(
                row({
                    status: INVOICE_STATUS.cancelled,
                    cancelledAt: new Date(),
                    cancelledByUserId: 447,
                }),
            );
            prisma.konstructorInvoice.update.mockResolvedValue(row());

            const result = await repository.restore(ID);

            expect(result.ok).toBe(true);
            const [[args]] = prisma.konstructorInvoice.update.mock
                .calls as Array<[{ data: Record<string, unknown> }]>;
            expect(args.data).toMatchObject({
                status: INVOICE_STATUS.issued,
                cancelledAt: null,
                cancelledByUserId: null,
            });
        });

        it('неаннулированный: отказ', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());

            await expect(repository.restore(ID)).resolves.toMatchObject({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notCancelled,
            });
            expect(prisma.konstructorInvoice.update).not.toHaveBeenCalled();
        });
    });

    describe('удаление', () => {
        it('аннулированный без долей удаляется, в ответе удалённый счёт', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(
                row({
                    status: INVOICE_STATUS.cancelled,
                    diskFileId: BigInt(9001),
                }),
            );

            const result = await repository.remove(ID);

            expect(result.ok).toBe(true);
            expect(prisma.konstructorInvoice.delete).toHaveBeenCalledWith({
                where: { id: ID },
            });
            if (result.ok) {
                expect(result.invoice.diskFileId).toBe(9001);
            }
        });

        it('выданный счёт не удаляется', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(row());

            await expect(repository.remove(ID)).resolves.toMatchObject({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notCancelled,
            });
            expect(prisma.konstructorInvoice.delete).not.toHaveBeenCalled();
        });

        it.each([
            ['снятые доли', 'allocation'],
            ['операция onec_payments со ссылкой на счёт', 'operation'],
        ])(
            'аннулированный, %s: удаления нет, 409 «история оплат»',
            async (_label, kind) => {
                prisma.konstructorInvoice.findUnique.mockResolvedValue(
                    row({ status: INVOICE_STATUS.cancelled }),
                );
                // активных долей нет: считаются только снятые или операции
                if (kind === 'allocation') {
                    prisma.onecPaymentAllocation.count.mockResolvedValue(1);
                } else {
                    prisma.onecPayment.count.mockResolvedValue(1);
                }

                await expect(repository.remove(ID)).resolves.toMatchObject({
                    ok: false,
                    denial: INVOICE_ACTION_DENIAL.hasHistory,
                });
                expect(prisma.konstructorInvoice.delete).not.toHaveBeenCalled();
            },
        );

        it('удалена последняя версия номера — предыдущая снова текущая', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(
                row({ status: INVOICE_STATUS.cancelled, version: 2 }),
            );
            prisma.konstructorInvoice.findFirst.mockResolvedValue(
                row({
                    id: 'prev',
                    version: 1,
                    supersededAt: new Date('2026-12-10T00:00:00Z'),
                }),
            );

            await repository.remove(ID);

            expect(prisma.konstructorInvoice.update).toHaveBeenCalledWith(
                expect.objectContaining({
                    where: { id: 'prev' },
                    data: expect.objectContaining({
                        supersededAt: null,
                    }) as unknown,
                }),
            );
        });

        it('удалена уже заменённая версия — предыдущие не трогаем', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(
                row({
                    status: INVOICE_STATUS.cancelled,
                    supersededAt: new Date('2026-12-11T00:00:00Z'),
                }),
            );

            await repository.remove(ID);

            expect(prisma.konstructorInvoice.update).not.toHaveBeenCalled();
        });

        it('restore: строки уже нет — not_found, берётся замок', async () => {
            prisma.konstructorInvoice.findUnique.mockResolvedValue(null);

            await expect(repository.restore(ID)).resolves.toEqual({
                ok: false,
                denial: INVOICE_ACTION_DENIAL.notFound,
            });
            expect(prisma.$queryRaw).toHaveBeenCalledTimes(1);
        });
    });
});
