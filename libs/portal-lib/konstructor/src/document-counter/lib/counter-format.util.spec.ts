import {
    fallbackDocumentNumber,
    formatDocumentNumber,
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

    describe('fallbackDocumentNumber: длина для 1С', () => {
        /** Местное время: месяц и день считаются в поясе сервера. */
        const at = (month: number, day: number) =>
            new Date(2026, month - 1, day, 12, 0, 0);

        beforeEach(() => jest.useFakeTimers());

        afterEach(() => {
            jest.useRealTimers();
            jest.restoreAllMocks();
        });

        it('поле номера счёта 1С — 11 знаков', () => {
            expect(ONEC_DOCUMENT_NUMBER_MAX_LENGTH).toBe(11);
        });

        it('худший случай: rqId из 4 знаков, 23 декабря, случайное 99 — ровно 11 знаков', () => {
            jest.setSystemTime(at(12, 23));
            jest.spyOn(Math, 'random').mockReturnValue(0.999999);

            const result = fallbackDocumentNumber(9999);

            expect(result).toBe('999912-9923');
            expect(result).toHaveLength(11);
        });

        it('обычный вид при rqId до 4 знаков не меняется: как у КП', () => {
            jest.setSystemTime(at(12, 23));
            jest.spyOn(Math, 'random').mockReturnValue(0.5);

            expect(fallbackDocumentNumber(112)).toBe('11212-5023');
            expect(fallbackDocumentNumber(7, 9)).toBe('712-5023');
        });

        it('места меньше: номер без дня, случайная часть на остаток', () => {
            jest.setSystemTime(at(12, 23));
            jest.spyOn(Math, 'random').mockReturnValue(0.999999);

            // два счёта в генерации: под «-1» два знака, базе остаётся 9
            expect(fallbackDocumentNumber(9999, 9)).toBe('999912-99');
            expect(fallbackDocumentNumber(112, 9)).toBe('11212-999');
            // rqId из 5 знаков в обычные 11 не влезает
            expect(fallbackDocumentNumber(12345, 11)).toBe('1234512-999');
        });

        it('rqId длиннее, чем позволяет место: его последние цифры', () => {
            jest.setSystemTime(at(12, 23));
            jest.spyOn(Math, 'random').mockReturnValue(0.999999);

            expect(fallbackDocumentNumber(1234567, 9)).toBe('456712-99');
        });

        it('любой rqId, дата и случайное: не длиннее места, один дефис, без 9 цифр подряд', () => {
            const rqIds = [
                1, 9, 42, 99, 100, 999, 1000, 9999, 10000, 99999, 123456,
                9999999, 123456789012,
            ];
            const budgets = [11, 9, 8];
            const dates = [at(1, 1), at(10, 10), at(12, 31)];
            const randoms = [0, 0.5, 0.999999];
            for (const date of dates) {
                jest.setSystemTime(date);
                for (const random of randoms) {
                    jest.spyOn(Math, 'random').mockReturnValue(random);
                    for (const rqId of rqIds) {
                        for (const budget of budgets) {
                            const result = fallbackDocumentNumber(rqId, budget);
                            expect(result.length).toBeLessThanOrEqual(budget);
                            expect(result.split('-')).toHaveLength(2);
                            // 9 и больше цифр подряд поиск оплат считает реквизитами
                            expect(result).not.toMatch(/\d{9}/);
                            if (String(rqId).length + 7 <= budget) {
                                expect(result.startsWith(String(rqId))).toBe(
                                    true,
                                );
                            }
                        }
                    }
                }
            }
        });

        it('меньше 8 знаков месту не отводится', () => {
            jest.setSystemTime(at(12, 23));
            jest.spyOn(Math, 'random').mockReturnValue(0.999999);

            expect(fallbackDocumentNumber(9999, 3)).toHaveLength(8);
        });
    });
});
