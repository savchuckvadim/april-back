import {
    CONVERSATION_MAX_RECORDS,
    CONVERSATION_OTHER_ENTITY_GAP_SEC,
} from '../conversation.const';
import {
    conversationChainOptionsOf,
    conversationEntityOf,
    conversationQueryOf,
    isOtherEntity,
    rowEntityOf,
} from '../conversation-rows.util';
import { T0, makeRow } from './conversation-source.fixture';

/**
 * Сущность CRM записей при склейке (ослабленный ключ поиска): строка
 * сущности, «разные сущности», запрос соседей без ограничения по сущности и
 * окна цепочки.
 */

describe('conversationEntityOf и rowEntityOf', () => {
    it('тип и номер — одной строкой', () => {
        expect(conversationEntityOf('deal', '9001')).toBe('deal:9001');
        expect(rowEntityOf(makeRow(1))).toBe('deal:9001');
    });

    it.each([
        ['без типа', null, '9001'],
        ['без номера', 'deal', null],
        ['пустой номер', 'deal', '  '],
        ['пустой тип', '', '9001'],
    ])('%s — null', (_title, entityType, entityId) => {
        expect(conversationEntityOf(entityType, entityId)).toBeNull();
    });
});

describe('isOtherEntity', () => {
    it('одна сделка — не другая сущность', () => {
        expect(isOtherEntity(makeRow(1), makeRow(2))).toBe(false);
    });

    it('другая сделка, другой тип с тем же номером, контакт — другая сущность', () => {
        expect(
            isOtherEntity(makeRow(1), makeRow(2, { entityId: '9002' })),
        ).toBe(true);
        expect(
            isOtherEntity(makeRow(1), makeRow(2, { entityType: 'contact' })),
        ).toBe(true);
    });

    it('сущность не задана хотя бы у одной — считается другой', () => {
        expect(isOtherEntity(makeRow(1, { entityId: null }), makeRow(2))).toBe(
            true,
        );
        expect(
            isOtherEntity(makeRow(1), makeRow(2, { entityType: null })),
        ).toBe(true);
    });
});

describe('conversationQueryOf', () => {
    it('менеджер якоря, время его звонка и отрезок ± 12 часов — без сущности CRM', () => {
        expect(conversationQueryOf(makeRow(1))).toEqual({
            userId: '17',
            around: T0,
            from: new Date(T0.getTime() - 12 * 3_600_000),
            to: new Date(T0.getTime() + 12 * 3_600_000),
        });
    });

    it.each([
        ['менеджера', { userId: null }],
        ['сущности CRM', { entityId: null }],
        ['времени звонка', { callStartedAt: null }],
        ['времени звонка (битое)', { callStartedAt: new Date('нет') }],
    ])('у якоря нет %s — null', (_title, over) => {
        expect(conversationQueryOf(makeRow(1, over))).toBeNull();
    });
});

describe('conversationChainOptionsOf', () => {
    it('окно по умолчанию (30 минут): разные сущности — 10 минут, записей не больше 5', () => {
        expect(conversationChainOptionsOf(1800)).toEqual({
            windowSec: 1800,
            maxRecords: CONVERSATION_MAX_RECORDS,
            otherEntityWindowSec: CONVERSATION_OTHER_ENTITY_GAP_SEC,
        });
        expect(CONVERSATION_OTHER_ENTITY_GAP_SEC).toBe(600);
    });

    it('окно уже 10 минут — для разных сущностей действует оно же', () => {
        expect(conversationChainOptionsOf(300).otherEntityWindowSec).toBe(300);
    });
});
