import 'reflect-metadata';
import { Prisma } from 'generated/prisma';
import { PrismaService } from '@lib/core';
import { InvoicePayLinkPrismaRepository } from '../repositories/invoice-pay-link.prisma.repository';

const row = (patch: Record<string, unknown> = {}) => ({
    id: 'c0ffee00-0000-4000-8000-000000000001',
    createdAt: new Date('2026-12-21T09:00:00Z'),
    updatedAt: new Date('2026-12-21T09:00:00Z'),
    portalId: BigInt(1),
    invoiceId: 'inv-1',
    provider: 'april_connect',
    siteKey: 'april',
    externalId: 'inv-1',
    payUrl: 'https://pay/x',
    qrUrl: null,
    status: 'pending',
    customerEmail: 'a@b.ru',
    amount: new Prisma.Decimal('45000.00'),
    createdByUserId: 447,
    ...patch,
});

describe('InvoicePayLinkPrismaRepository', () => {
    const model = {
        findUnique: jest.fn(),
        findMany: jest.fn(),
        create: jest.fn(),
    };
    let repo: InvoicePayLinkPrismaRepository;

    beforeEach(() => {
        Object.values(model).forEach(fn => fn.mockReset());
        repo = new InvoicePayLinkPrismaRepository({
            konstructorInvoicePayLink: model,
        } as unknown as PrismaService);
    });

    it('строка в доменный вид: bigint и Decimal в числа, неизвестный статус в unknown', async () => {
        model.findUnique.mockResolvedValue(row({ status: 'weird' }));
        const link = await repo.findByInvoice('inv-1', 'april_connect');
        expect(model.findUnique).toHaveBeenCalledWith({
            where: {
                invoiceId_provider: {
                    invoiceId: 'inv-1',
                    provider: 'april_connect',
                },
            },
        });
        expect(link).toMatchObject({
            portalId: 1,
            amount: 45000,
            status: 'unknown',
            payUrl: 'https://pay/x',
        });
    });

    it('ссылки нет — null', async () => {
        model.findUnique.mockResolvedValue(null);
        await expect(
            repo.findByInvoice('inv-1', 'april_connect'),
        ).resolves.toBeNull();
    });

    it('пустой список счетов: в базу не ходит', async () => {
        await expect(repo.findByInvoices([])).resolves.toEqual(new Map());
        expect(model.findMany).not.toHaveBeenCalled();
    });

    it('ссылки списка одним запросом; у счёта с двумя ссылками берётся свежая', async () => {
        model.findMany.mockResolvedValue([
            row({ payUrl: 'https://pay/old' }),
            row({ payUrl: 'https://pay/new' }),
            row({ invoiceId: 'inv-2', payUrl: 'https://pay/two' }),
        ]);
        const found = await repo.findByInvoices(['inv-1', 'inv-2', 'inv-3']);
        expect(model.findMany).toHaveBeenCalledTimes(1);
        expect(model.findMany).toHaveBeenCalledWith({
            where: { invoiceId: { in: ['inv-1', 'inv-2', 'inv-3'] } },
            orderBy: { createdAt: 'asc' },
        });
        expect(found.get('inv-1')?.payUrl).toBe('https://pay/new');
        expect(found.get('inv-2')?.payUrl).toBe('https://pay/two');
        expect(found.has('inv-3')).toBe(false);
    });

    const input = {
        portalId: 1,
        invoiceId: 'inv-1',
        provider: 'april_connect',
        siteKey: 'april',
        externalId: 'inv-1',
        payUrl: 'https://pay/x',
        qrUrl: null,
        status: 'pending' as const,
        customerEmail: 'a@b.ru',
        amount: 45000,
        createdByUserId: 447,
    };

    it('запись: новая строка с uuid, портал bigint, created: true', async () => {
        model.create.mockResolvedValue(row());
        const result = await repo.create(input);
        const arg = (model.create.mock.calls as unknown[][])[0][0] as {
            data: Record<string, unknown>;
        };
        expect(arg.data).toMatchObject({
            portalId: BigInt(1),
            createdByUserId: 447,
            customerEmail: 'a@b.ru',
            amount: 45000,
        });
        expect(typeof arg.data.id).toBe('string');
        expect(result.created).toBe(true);
        expect(result.link.amount).toBe(45000);
    });

    it('такая строка уже есть (P2002): создана не нами, возвращается существующая без изменений', async () => {
        model.create.mockRejectedValue(
            new Prisma.PrismaClientKnownRequestError('dup', {
                code: 'P2002',
                clientVersion: 'test',
            }),
        );
        model.findUnique.mockResolvedValue(row({ payUrl: 'https://pay/old' }));
        const result = await repo.create(input);
        expect(result.created).toBe(false);
        expect(result.link.payUrl).toBe('https://pay/old');
    });

    it('другая ошибка базы пробрасывается', async () => {
        model.create.mockRejectedValue(new Error('db down'));
        await expect(repo.create(input)).rejects.toThrow('db down');
    });
});
