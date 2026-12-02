import { CONVERSATION_MAX_RECORDS } from '../conversation.const';
import {
    conversationEntityOf,
    entityNamesOf,
    entityTitleOf,
    isOtherEntity,
    rowEntityOf,
} from '../conversation-entity.util';
import {
    conversationChainOptionsOf,
    conversationQueryOf,
} from '../conversation-rows.util';
import { T0, makeRow } from './conversation-source.fixture';

/**
 * Сущность CRM записей при склейке (перезвон из другой карточки): строка
 * сущности, «разные сущности», подпись карточки для модели, запрос соседей
 * по режиму и окна цепочки.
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

describe('entityTitleOf и entityNamesOf', () => {
    it('тип словами, название в кавычках, если оно есть', () => {
        expect(entityTitleOf('deal', 'ООО Ромашка')).toBe(
            'сделка «ООО Ромашка»',
        );
        expect(entityTitleOf('contact', null)).toBe('контакт');
        expect(entityTitleOf('company', ' ')).toBe('компания');
        expect(entityTitleOf('lead', null)).toBe('лид');
        expect(entityTitleOf('smart', null)).toBe('карточка');
        expect(entityTitleOf(null, null)).toBe('карточка');
    });

    it('названия кандидатов по номеру записи — только заданные', () => {
        const base = {
            activityId: null,
            callStartedAt: T0,
            durationSec: 60,
            entityType: 'deal',
            entityId: '9001',
        };

        expect([
            ...entityNamesOf([
                { ...base, id: 1, entityName: ' ООО Ромашка ' },
                { ...base, id: 2, entityName: null },
                { ...base, id: 3, entityName: '' },
            ]),
        ]).toEqual([[1, 'ООО Ромашка']]);
    });
});

describe('conversationQueryOf', () => {
    const range = {
        from: new Date(T0.getTime() - 12 * 3_600_000),
        to: new Date(T0.getTime() + 12 * 3_600_000),
    };

    it('перезвон из другой карточки выключен — запрос по сущности якоря, как раньше', () => {
        expect(conversationQueryOf(makeRow(1), 'off')).toEqual({
            userId: '17',
            entity: { type: 'deal', id: '9001' },
            ...range,
        });
    });

    it.each(['shadow', 'on'] as const)(
        'режим %s — запрос по менеджеру без сущности',
        mode => {
            expect(conversationQueryOf(makeRow(1), mode)).toEqual({
                userId: '17',
                entity: null,
                ...range,
            });
        },
    );

    it.each([
        ['менеджера', { userId: null }],
        ['сущности CRM', { entityId: null }],
        ['времени звонка', { callStartedAt: null }],
        ['времени звонка (битое)', { callStartedAt: new Date('нет') }],
    ])('у якоря нет %s — null', (_title, over) => {
        expect(conversationQueryOf(makeRow(1, over), 'on')).toBeNull();
    });
});

describe('conversationChainOptionsOf', () => {
    const settings = {
        windowSec: 1800,
        otherEntityMode: 'on' as const,
        otherEntityWindowSec: 600,
    };

    it('перезвон из другой карточки выключен — окна разных сущностей нет', () => {
        expect(
            conversationChainOptionsOf({ ...settings, otherEntityMode: 'off' }),
        ).toEqual({
            windowSec: 1800,
            maxRecords: CONVERSATION_MAX_RECORDS,
            otherEntityWindowSec: null,
        });
    });

    it('теневой режим и включено — окно разных сущностей из настройки', () => {
        expect(conversationChainOptionsOf(settings).otherEntityWindowSec).toBe(
            600,
        );
        expect(
            conversationChainOptionsOf({
                ...settings,
                otherEntityMode: 'shadow',
            }).otherEntityWindowSec,
        ).toBe(600);
    });

    it('окно разных сущностей не шире окна склейки', () => {
        expect(
            conversationChainOptionsOf({ ...settings, windowSec: 300 })
                .otherEntityWindowSec,
        ).toBe(300);
    });
});
