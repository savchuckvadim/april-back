import {
    countOwnerSkip,
    formatScanSummary,
    newScanResult,
} from '../call-scan-result.util';

const fresh = () =>
    newScanResult('gsr.bitrix24.ru', 14, {
        truncated: false,
        totalByFilter: 14,
    });

describe('newScanResult', () => {
    it('все счётчики нулевые, выборка — как её отдал Битрикс', () => {
        expect(fresh()).toEqual({
            domain: 'gsr.bitrix24.ru',
            found: 14,
            alreadyProcessed: 0,
            skippedNonDeal: 0,
            skippedNoAudio: 0,
            skippedNotSales: 0,
            skippedTooFresh: 0,
            takenByClientCard: 0,
            resolvedDeal: 0,
            willTake: 0,
            willTakeByDuration: {
                upTo3Min: 0,
                from3to10Min: 0,
                from10to25Min: 0,
                from25Min: 0,
            },
            enqueued: 0,
            truncated: false,
            totalByFilter: 14,
        });
    });
});

describe('countOwnerSkip', () => {
    it('каждая причина — в свой счётчик', () => {
        const result = fresh();
        countOwnerSkip(result, 'nonDeal');
        countOwnerSkip(result, 'nonDeal');
        countOwnerSkip(result, 'noAudio');
        expect(result).toMatchObject({
            skippedNonDeal: 2,
            skippedNoAudio: 1,
        });
    });
});

describe('formatScanSummary', () => {
    it('новые настройки выключены — строка журнала прежняя, ни одного нового слова', () => {
        const result = fresh();
        result.enqueued = 3;
        result.alreadyProcessed = 5;
        result.skippedNonDeal = 2;
        result.skippedNoAudio = 1;
        result.skippedNotSales = 3;
        expect(formatScanSummary(result, 0, false)).toBe(
            'Скан gsr.bitrix24.ru: найдено 14, в очередь 3, уже обработано 5, не сделки 2, ' +
                'без аудио 1, не менеджеры ОП 3',
        );
    });

    it('прежние добавки — вне списка сотрудников и не влезло в лимит — на своих местах', () => {
        const result = fresh();
        result.skippedNotDemo = 4;
        expect(formatScanSummary(result, 6, false)).toBe(
            'Скан gsr.bitrix24.ru: найдено 14, в очередь 0, уже обработано 0, не сделки 0, ' +
                'без аудио 0, не менеджеры ОП 0, вне списка сотрудников 4, не влезло в лимит прохода 6',
        );
    });

    it('новые счётчики печатаются, когда они не нулевые', () => {
        const result = fresh();
        result.takenByClientCard = 2;
        result.resolvedDeal = 1;
        result.skippedTooFresh = 4;
        const line = formatScanSummary(result, 0, false);
        expect(line).toContain('взято звонков не из сделки и не из лида 2');
        expect(line).toContain('из них со сделкой 1');
        expect(line).toContain('слишком свежих 4');
    });

    it('подсчёт: «Подсчёт скана» и «возьмётся» вместо «в очередь»; лимит прохода не упоминается', () => {
        const result = fresh();
        result.willTake = 7;
        const line = formatScanSummary(result, 9, true);
        expect(
            line.startsWith(
                'Подсчёт скана gsr.bitrix24.ru: найдено 14, возьмётся 7',
            ),
        ).toBe(true);
        expect(line).not.toContain('в очередь');
        expect(line).not.toContain('лимит прохода');
    });
});
