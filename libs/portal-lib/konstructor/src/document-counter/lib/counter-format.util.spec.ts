import {
    fallbackDocumentNumber,
    fallbackInvoiceNumber,
    formatDocumentNumber,
    INVOICE_FALLBACK_BASE_MAX_LENGTH,
    nextCounterValue,
    ONEC_DOCUMENT_NUMBER_MAX_LENGTH,
} from './counter-format.util';

interface FormatPivot {
    prefix: string | null;
    postfix: string | null;
    day: boolean;
    month: boolean;
    year: boolean;
}

const basePivot: FormatPivot = {
    prefix: null,
    postfix: null,
    day: false,
    month: false,
    year: false,
};

describe('counter-format.util', () => {
    describe('nextCounterValue', () => {
        it('прибавляет шаг к текущему значению', () => {
            expect(nextCounterValue(5, 1)).toBe(6);
            expect(nextCounterValue(10, 5)).toBe(15);
        });

        it('с нуля первый номер равен шагу', () => {
            expect(nextCounterValue(0, 1)).toBe(1);
            expect(nextCounterValue(0, 10)).toBe(10);
        });
    });

    describe('formatDocumentNumber', () => {
        beforeAll(() => {
            jest.useFakeTimers();
            jest.setSystemTime(new Date('2026-04-09T10:00:00Z'));
        });

        afterAll(() => {
            jest.useRealTimers();
        });

        it('возвращает только число, когда нет ни префикса, ни флагов даты', () => {
            expect(formatDocumentNumber(basePivot, 42)).toBe('42');
        });

        it('добавляет префикс перед числом', () => {
            const result = formatDocumentNumber(
                { ...basePivot, prefix: 'INV' },
                7,
            );
            expect(result).toBe('INV-7');
        });

        it('добавляет постфикс в конец', () => {
            const result = formatDocumentNumber(
                { ...basePivot, postfix: '2026' },
                7,
            );
            expect(result).toBe('7-2026');
        });

        it('добавляет день, месяц и год с padStart для дня/месяца', () => {
            const result = formatDocumentNumber(
                {
                    ...basePivot,
                    prefix: 'INV',
                    day: true,
                    month: true,
                    year: true,
                },
                15,
            );
            // 2026-04-09 в UTC — в локальной таре сервера дата может отличаться,
            // но порядок частей фиксирован.
            expect(result).toMatch(/^INV-15-\d{2}-\d{2}-\d{4}$/);
        });

        it('собирает префикс + число + дату + постфикс в нужном порядке', () => {
            const result = formatDocumentNumber(
                {
                    prefix: 'A',
                    postfix: 'Z',
                    day: true,
                    month: true,
                    year: true,
                },
                1,
            );
            expect(result).toMatch(/^A-1-\d{2}-\d{2}-\d{4}-Z$/);
        });
    });

    describe('fallbackDocumentNumber', () => {
        beforeAll(() => {
            jest.useFakeTimers();
            jest.setSystemTime(new Date('2026-04-09T10:00:00Z'));
        });

        afterAll(() => {
            jest.useRealTimers();
        });

        it('возвращает строку, начинающуюся с rqId', () => {
            const result = fallbackDocumentNumber(123);
            expect(result.startsWith('123')).toBe(true);
        });

        it('содержит ровно одну "-" — разделитель между блоками', () => {
            const result = fallbackDocumentNumber(1);
            expect(result.split('-')).toHaveLength(2);
        });

        it('соответствует шаблону `${rqId}${month}-${random}${day}`', () => {
            jest.spyOn(Math, 'random').mockReturnValue(0);
            const result = fallbackDocumentNumber(5);
            expect(result).toMatch(/^5\d+-1\d+$/);
            jest.spyOn(Math, 'random').mockRestore();
        });
    });

    describe('fallbackInvoiceNumber: запасной номер счёта под 1С', () => {
        afterEach(() => jest.restoreAllMocks());

        it('поле номера счёта 1С — 11 знаков, запасному номеру по умолчанию 9: место под «-9»', () => {
            expect(ONEC_DOCUMENT_NUMBER_MAX_LENGTH).toBe(11);
            expect(INVOICE_FALLBACK_BASE_MAX_LENGTH).toBe(9);
        });

        it('rqId через дефис, случайная часть на всё место: худший случай при rqId из 4 знаков', () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.999999);

            // экран КП: число счетов неизвестно, «1234-9999-9» — 11
            expect(fallbackInvoiceNumber(1234)).toBe('1234-9999');
            // ручка «только счёт», один счёт: всё поле 1С
            expect(fallbackInvoiceNumber(1234, 11)).toBe('1234-999999');
            // до десяти счетов: место под «-9»
            expect(fallbackInvoiceNumber(1234, 9)).toBe('1234-9999');
        });

        it('ведущие нули случайной части сохраняются, ширина не больше 6 цифр', () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.000042);

            expect(fallbackInvoiceNumber(7, 11)).toBe('7-000042');
            expect(fallbackInvoiceNumber(7)).toBe('7-000042');
        });

        it('номера разных реквизитов не склеиваются: «1-112…» и «11-12…» различимы', () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.1212);

            expect(fallbackInvoiceNumber(1)).not.toBe(
                fallbackInvoiceNumber(11),
            );
        });

        it('rqId длиннее, чем позволяет место: его последние цифры', () => {
            jest.spyOn(Math, 'random').mockReturnValue(0.999999);

            expect(fallbackInvoiceNumber(1234567, 9)).toBe('234567-99');
            expect(fallbackInvoiceNumber(9999, 3)).toBe('9999-999');
        });

        it('любой rqId и случайное: не длиннее места (не меньше 8), один дефис, без 9 цифр подряд', () => {
            const rqIds = [
                1, 9, 42, 99, 100, 999, 1000, 9999, 10000, 99999, 123456,
                9999999, 123456789012,
            ];
            for (const random of [0, 0.5, 0.999999]) {
                jest.spyOn(Math, 'random').mockReturnValue(random);
                for (const rqId of rqIds) {
                    for (const budget of [11, 9, 8, undefined]) {
                        const result = fallbackInvoiceNumber(rqId, budget);
                        expect(result.length).toBeLessThanOrEqual(budget ?? 9);
                        expect(result.split('-')).toHaveLength(2);
                        // 9 и больше цифр подряд поиск оплат считает реквизитами
                        expect(result).not.toMatch(/\d{9}/);
                        if (String(rqId).length + 3 <= (budget ?? 9)) {
                            expect(result.startsWith(`${rqId}-`)).toBe(true);
                        }
                    }
                }
            }
        });
    });
});
