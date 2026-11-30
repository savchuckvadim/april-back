import {
    aiEntityOf,
    entityColumnsOf,
    hasCardOf,
} from '../use-cases/call-entity.util';

/** Сущность звонка в задании конвейера: сделка, лид, компания, контакт, «нет». */
describe('entityColumnsOf (строка расшифровки)', () => {
    it.each([
        ['deal', 555],
        ['lead', 66],
        ['company', 22],
        ['contact', 11],
    ] as const)('«%s» — тип и номер строками', (entityType, dealId) => {
        expect(entityColumnsOf({ entityType, dealId })).toEqual({
            entityType,
            entityId: String(dealId),
        });
    });

    it('тип не задан (старые задания) — сделка', () => {
        expect(entityColumnsOf({ dealId: 555 })).toEqual({
            entityType: 'deal',
            entityId: '555',
        });
    });

    it('«нет сущности» — пусто (в базу пишется NULL)', () => {
        expect(entityColumnsOf({ entityType: 'none', dealId: 0 })).toEqual({});
    });
});

describe('aiEntityOf (записи ais)', () => {
    it('сделка, лид, компания, контакт — тип и номер числом', () => {
        expect(aiEntityOf({ entityType: 'company', dealId: 22 })).toEqual({
            entity_type: 'company',
            entity_id: 22,
        });
        expect(aiEntityOf({ dealId: 555 })).toEqual({
            entity_type: 'deal',
            entity_id: 555,
        });
    });

    it('«нет сущности» — без типа и номера', () => {
        expect(aiEntityOf({ entityType: 'none', dealId: 0 })).toEqual({});
    });
});

describe('hasCardOf (карточка «AI-анализ звонков» и таймлайн)', () => {
    it('сделка и лид — есть; тип не задан — есть', () => {
        expect(hasCardOf({ entityType: 'deal', dealId: 1 })).toBe(true);
        expect(hasCardOf({ entityType: 'lead', dealId: 1 })).toBe(true);
        expect(hasCardOf({ dealId: 1 })).toBe(true);
    });

    it('компания, контакт и «нет сущности» — нет', () => {
        for (const entityType of ['company', 'contact', 'none'] as const) {
            expect(hasCardOf({ entityType, dealId: 1 })).toBe(false);
        }
    });

    it('флаг skipCard (догон прошлого) отключает карточку и у сделки', () => {
        expect(
            hasCardOf({ entityType: 'deal', dealId: 1, skipCard: true }),
        ).toBe(false);
    });
});
