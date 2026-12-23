import {
    compareTaskStoreCounts,
    compareTaskStoreIds,
    formatTaskStoreCheckLine,
} from '../task-store-check.util';

describe('сверка «Битрикс против базы»', () => {
    it('числа: нет числа — 0; обрезанные Битриксом не сравниваются; пример — первое расхождение', () => {
        const check = compareTaskStoreCounts(
            new Map([
                ['1', 45],
                ['2', 3],
                ['3', 2000],
            ]),
            new Map([
                ['1', 47],
                ['3', 2400],
            ]),
            { userIds: ['1', '2', '3', '4', '4'], skipUserIds: ['3'] },
        );
        expect(check).toEqual({
            matched: 1,
            mismatched: 2,
            skipped: 1,
            sample: { userId: '1', bitrix: 45, store: 47 },
        });
    });

    it('состав: одинаковые числа, разные задачи — расхождение с номерами', () => {
        const check = compareTaskStoreIds(
            new Map([['7', [1, 2, 3]]]),
            new Map([['7', [1, 2, 4]]]),
            { userIds: [7] },
        );
        expect(check).toEqual({
            matched: 0,
            mismatched: 1,
            skipped: 0,
            sample: { userId: '7', bitrix: 3, store: 3, differentIds: [3, 4] },
        });
        expect(
            compareTaskStoreIds(
                new Map([['7', [2, 1]]]),
                new Map([['7', [1, 2]]]),
                { userIds: [7] },
            ).matched,
        ).toBe(1);
    });

    it('строка журнала — формат задания', () => {
        expect(
            formatTaskStoreCheckLine(
                {
                    domain: 'garantservisvoronezh.bitrix24.ru',
                    consumer: 'отчёт «Просрочено (задачи)»',
                    period: '2026-12-01…2026-12-31',
                },
                {
                    matched: 20,
                    mismatched: 2,
                    skipped: 1,
                    sample: { userId: '123', bitrix: 45, store: 47 },
                },
                'база на 2026-12-23T07:00:00.000Z (0 мин назад)',
            ),
        ).toBe(
            '[task-store check] garantservisvoronezh.bitrix24.ru отчёт «Просрочено (задачи)» 2026-12-01…2026-12-31: ' +
                'совпало 20, расхождений 2, пример: сотрудник 123 — Битрикс 45 → база 47, ' +
                'не сравнивали 1 (Битрикс упёрся в предохранитель); база на 2026-12-23T07:00:00.000Z (0 мин назад)',
        );
    });
});
