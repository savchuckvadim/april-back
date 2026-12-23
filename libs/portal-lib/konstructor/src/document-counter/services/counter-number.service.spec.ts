/* eslint-disable @typescript-eslint/unbound-method */
import { Logger } from '@nestjs/common';
import { Test, TestingModule } from '@nestjs/testing';
import { rq_counter } from 'generated/prisma';
import { CounterNumberService } from './counter-number.service';
import { CounterRepository } from '../repository/counter.repository';
import { CounterType } from '../lib/counter-type.enum';

interface PivotShape {
    rq_id: bigint;
    counter_id: bigint;
    value: number;
    type: CounterType;
    prefix: string | null;
    postfix: string | null;
    day: boolean;
    year: boolean;
    month: boolean;
    count: number;
    size: number;
}

const buildPivot = (overrides: Partial<PivotShape> = {}): rq_counter => {
    return {
        rq_id: 1n,
        counter_id: 2n,
        value: 0,
        type: CounterType.OFFER,
        prefix: 'INV',
        postfix: null,
        day: false,
        year: false,
        month: false,
        count: 5,
        size: 1,
        ...overrides,
    } as unknown as rq_counter;
};

describe('CounterNumberService', () => {
    let service: CounterNumberService;
    let repo: jest.Mocked<CounterRepository>;

    beforeEach(async () => {
        const repoMock: Partial<jest.Mocked<CounterRepository>> = {
            findPivot: jest.fn(),
            incrementAndGet: jest.fn(),
            setCurrent: jest.fn(),
        };

        const module: TestingModule = await Test.createTestingModule({
            providers: [
                CounterNumberService,
                { provide: CounterRepository, useValue: repoMock },
            ],
        }).compile();

        service = module.get(CounterNumberService);
        repo = module.get(CounterRepository);
    });

    describe('getNextNumber', () => {
        it('инкрементирует счётчик и возвращает форматированный номер', async () => {
            repo.findPivot.mockResolvedValue(buildPivot({ prefix: 'INV' }));
            repo.incrementAndGet.mockResolvedValue(6);

            const result = await service.getNextNumber(1, CounterType.OFFER);

            expect(repo.findPivot).toHaveBeenCalledWith(1, CounterType.OFFER);
            expect(repo.incrementAndGet).toHaveBeenCalledWith(1n, 2n, 1);
            expect(result).toBe('INV-6');
        });

        it('возвращает fallback, если pivot не найден', async () => {
            repo.findPivot.mockResolvedValue(null);

            const result = await service.getNextNumber(99, CounterType.OFFER);

            expect(repo.incrementAndGet).not.toHaveBeenCalled();
            expect(result.startsWith('99')).toBe(true);
        });
    });

    describe('getNextNumberIfConfigured', () => {
        it('счётчик настроен: инкрементирует и форматирует номер', async () => {
            repo.findPivot.mockResolvedValue(buildPivot({ prefix: 'INV' }));
            repo.incrementAndGet.mockResolvedValue(6);

            const result = await service.getNextNumberIfConfigured(
                1,
                CounterType.INVOICE,
            );

            expect(repo.incrementAndGet).toHaveBeenCalledWith(1n, 2n, 1);
            expect(result).toBe('INV-6');
        });

        it('счётчика нет: null, без запасного номера и без инкремента', async () => {
            repo.findPivot.mockResolvedValue(null);

            const result = await service.getNextNumberIfConfigured(
                99,
                CounterType.INVOICE,
            );

            expect(result).toBeNull();
            expect(repo.incrementAndGet).not.toHaveBeenCalled();
        });
    });

    describe('номер счёта длиннее поля 1С', () => {
        let warn: jest.SpyInstance;

        beforeEach(() => {
            warn = jest
                .spyOn(Logger.prototype, 'warn')
                .mockImplementation(() => undefined);
        });

        afterEach(() => jest.restoreAllMocks());

        it('выдаётся без сокращения, владельцу warn с подсказкой', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'Г1', year: true }),
            );
            repo.incrementAndGet.mockResolvedValue(1000);

            const result = await service.getNextNumberIfConfigured(
                15,
                CounterType.INVOICE,
            );

            expect(result).toMatch(/^Г1-1000-\d{4}$/);
            expect(result).toHaveLength(12);
            expect(warn).toHaveBeenCalledTimes(1);
            const [[text]] = warn.mock.calls as Array<[string]>;
            expect(text).toContain('Реквизиты 15: нумератор счетов выдал №');
            expect(text).toContain('вмещает 11 знаков');
        });

        it('тот же длинный номер у getNextNumber (экран КП) — тоже warn', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'Г1', year: true }),
            );
            repo.incrementAndGet.mockResolvedValue(1000);

            await service.getNextNumber(15, CounterType.INVOICE);

            expect(warn).toHaveBeenCalledTimes(1);
        });

        it('номер счёта до 11 знаков и длинный номер коммерческого предложения — без warn', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'Г1', year: true }),
            );
            repo.incrementAndGet.mockResolvedValue(15);

            await service.getNextNumberIfConfigured(15, CounterType.INVOICE);
            repo.incrementAndGet.mockResolvedValue(1000);
            await service.getNextNumber(15, CounterType.OFFER);

            expect(warn).not.toHaveBeenCalled();
        });
    });

    describe('fallbackInvoiceNumber', () => {
        it('запасной номер счёта; счётчик не трогается', () => {
            const plain = service.fallbackInvoiceNumber(9999);
            const wide = service.fallbackInvoiceNumber(9999, 11);

            expect(plain).toMatch(/^9999-\d{4}$/);
            expect(wide).toMatch(/^9999-\d{6}$/);
            expect(repo.findPivot).not.toHaveBeenCalled();
            expect(repo.incrementAndGet).not.toHaveBeenCalled();
        });
    });

    describe('путь экрана КП без нумератора: длина номера', () => {
        it('счёт: запасной номер с местом под «-9», вместе с ним не длиннее 11', async () => {
            repo.findPivot.mockResolvedValue(null);

            for (const rqId of [7, 112, 9999, 99999]) {
                const next = await service.getNextNumber(
                    rqId,
                    CounterType.INVOICE,
                );
                const peek = await service.peekCurrentNumber(
                    rqId,
                    CounterType.INVOICE,
                );
                const preview = await service.previewNextNumber(
                    rqId,
                    CounterType.INVOICE,
                );
                for (const number of [next, peek, preview]) {
                    expect(number.length).toBeLessThanOrEqual(9);
                    expect(`${number}-9`.length).toBeLessThanOrEqual(11);
                }
                expect(next.startsWith(`${rqId}-`)).toBe(true);
            }
        });

        it('КП-предложение и договор: прежний вид запасного номера', async () => {
            repo.findPivot.mockResolvedValue(null);

            const offer = await service.getNextNumber(
                123456,
                CounterType.OFFER,
            );
            const contract = await service.getNextNumber(
                123456,
                CounterType.CONTRACT,
            );

            expect(offer).toMatch(/^123456\d{1,2}-\d{2,4}$/);
            expect(contract).toMatch(/^123456\d{1,2}-\d{2,4}$/);
        });
    });

    describe('peekCurrentNumber', () => {
        it('возвращает текущее значение без инкремента', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'INV', count: 12 }),
            );

            const result = await service.peekCurrentNumber(
                1,
                CounterType.OFFER,
            );

            expect(repo.incrementAndGet).not.toHaveBeenCalled();
            expect(repo.setCurrent).not.toHaveBeenCalled();
            expect(result).toBe('INV-12');
        });

        it('возвращает fallback, если pivot не найден', async () => {
            repo.findPivot.mockResolvedValue(null);

            const result = await service.peekCurrentNumber(
                7,
                CounterType.INVOICE,
            );

            expect(result.startsWith('7')).toBe(true);
        });
    });

    describe('previewNextNumber', () => {
        it('возвращает номер следующего next и не пишет в базу', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'INV', count: 5 }),
            );

            const result = await service.previewNextNumber(
                1,
                CounterType.OFFER,
            );

            expect(repo.findPivot).toHaveBeenCalledWith(1, CounterType.OFFER);
            expect(repo.incrementAndGet).not.toHaveBeenCalled();
            expect(repo.setCurrent).not.toHaveBeenCalled();
            expect(result).toBe('INV-6');
        });

        it('шаг берётся из size связи', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'INV', count: 10, size: 5 }),
            );

            const result = await service.previewNextNumber(
                1,
                CounterType.OFFER,
            );

            expect(result).toBe('INV-15');
        });

        it('два просмотра подряд дают одинаковый номер', async () => {
            repo.findPivot.mockResolvedValue(
                buildPivot({ prefix: 'INV', count: 5 }),
            );

            const first = await service.previewNextNumber(1, CounterType.OFFER);
            const second = await service.previewNextNumber(
                1,
                CounterType.OFFER,
            );

            expect(first).toBe(second);
            expect(repo.incrementAndGet).not.toHaveBeenCalled();
        });

        it('возвращает fallback, если pivot не найден', async () => {
            repo.findPivot.mockResolvedValue(null);

            const result = await service.previewNextNumber(
                7,
                CounterType.INVOICE,
            );

            expect(repo.incrementAndGet).not.toHaveBeenCalled();
            expect(result.startsWith('7')).toBe(true);
        });

        describe('формат с префиксом, датой и постфиксом', () => {
            beforeAll(() => {
                jest.useFakeTimers();
                // Локальный полдень: день, месяц и год не зависят от пояса.
                jest.setSystemTime(new Date(2026, 3, 9, 12, 0, 0));
            });

            afterAll(() => {
                jest.useRealTimers();
            });

            it('совпадает с форматом next: число на шаг больше текущего', async () => {
                const pivot = buildPivot({
                    prefix: 'A',
                    postfix: 'Z',
                    day: true,
                    month: true,
                    year: true,
                    count: 3,
                });
                repo.findPivot.mockResolvedValue(pivot);
                repo.incrementAndGet.mockResolvedValue(4);

                const preview = await service.previewNextNumber(
                    1,
                    CounterType.OFFER,
                );
                const next = await service.getNextNumber(1, CounterType.OFFER);

                expect(preview).toBe('A-4-09-04-2026-Z');
                expect(next).toBe(preview);
            });
        });
    });

    describe('setCurrent', () => {
        it('устанавливает значение через репозиторий и возвращает форматированный номер', async () => {
            repo.findPivot.mockResolvedValue(buildPivot({ prefix: 'INV' }));
            repo.setCurrent.mockResolvedValue(100);

            const result = await service.setCurrent(1, CounterType.OFFER, 100);

            expect(repo.findPivot).toHaveBeenCalledWith(1, CounterType.OFFER);
            expect(repo.setCurrent).toHaveBeenCalledWith(1n, 2n, 100);
            expect(result).toBe('INV-100');
        });

        it('возвращает fallback и не вызывает setCurrent, если pivot не найден', async () => {
            repo.findPivot.mockResolvedValue(null);

            const result = await service.setCurrent(
                42,
                CounterType.CONTRACT,
                5,
            );

            expect(repo.setCurrent).not.toHaveBeenCalled();
            expect(result.startsWith('42')).toBe(true);
        });

        it('пробрасывает ошибку репозитория наверх', async () => {
            repo.findPivot.mockResolvedValue(buildPivot());
            repo.setCurrent.mockRejectedValue(new Error('db down'));

            await expect(
                service.setCurrent(1, CounterType.OFFER, 10),
            ).rejects.toThrow('db down');
        });
    });
});
