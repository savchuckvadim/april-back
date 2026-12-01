import { portalCardFlagsOf } from '../use-cases/call-card-setting.util';

/**
 * Настройка портала «создавать карточки» → флаги задания звонка для
 * автоматических путей (обход, вечерний догон, повторное распознавание).
 */
describe('portalCardFlagsOf', () => {
    it('карточки включены (по умолчанию) — только createSmartItem, флага skipCard нет вовсе', () => {
        const flags = portalCardFlagsOf(true);
        expect(flags).toEqual({ createSmartItem: true });
        // Ни `skipCard: false`, ни undefined-ключа: правило «звонок без
        // сделки и лида — без карточки» у постановщика остаётся в силе.
        expect(flags).not.toHaveProperty('skipCard');
    });

    it('карточки выключены — без базового элемента и без карточки разбора (skipCard)', () => {
        expect(portalCardFlagsOf(false)).toEqual({
            createSmartItem: false,
            skipCard: true,
        });
    });
});
