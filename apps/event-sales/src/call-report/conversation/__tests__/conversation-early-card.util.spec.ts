import type { AiEntityDto } from '@lib/call-lib';
import {
    cardItemIdOf,
    pendingCardNoteOf,
} from '../conversation-early-card.util';

/**
 * Карточка ранней записи и то, что в её таймлайн ещё надо записать: карточка
 * берётся у последнего разбора записи (в том числе снятого пометкой), запись
 * в таймлайн нужна, пока в пометке нет признака «записано».
 */

const ai = (id: string, over: Record<string, unknown>): AiEntityDto =>
    ({
        transcription_id: '1',
        status: 'done',
        ...over,
        id,
    }) as unknown as AiEntityDto;

const analysis = (id: string, itemId: string, status = 'superseded') =>
    ai(id, { type: 'agent-analysis', status, report_item_id: itemId });

const marker = (id: string, userResult: unknown, status = 'done') =>
    ai(id, {
        type: 'conversation-record',
        status,
        user_result: userResult,
    });

const MARK = { mainTranscriptionId: 3, order: 1 };

describe('cardItemIdOf', () => {
    it('карточка последнего разбора записи, даже снятого пометкой', () => {
        expect(
            cardItemIdOf([analysis('10', '500'), analysis('12', '501')]),
        ).toBe(501);
    });

    it('номера записей сравниваются как числа', () => {
        expect(
            cardItemIdOf([analysis('9', '500'), analysis('10', '501')]),
        ).toBe(501);
    });

    it('у последнего разбора карточки нет — берётся карточка предыдущего, у которого она есть', () => {
        expect(cardItemIdOf([analysis('10', '500'), analysis('12', '')])).toBe(
            500,
        );
    });

    it('карточки нет, разборов нет, чужой тип записи или мусор в номере — null', () => {
        expect(cardItemIdOf([])).toBeNull();
        expect(cardItemIdOf([analysis('10', '')])).toBeNull();
        expect(
            cardItemIdOf([
                ai('10', { type: 'call-classify', report_item_id: '500' }),
            ]),
        ).toBeNull();
        expect(cardItemIdOf([analysis('10', 'abc')])).toBeNull();
        expect(cardItemIdOf([analysis('10', '0')])).toBeNull();
    });
});

describe('pendingCardNoteOf', () => {
    it('пометка, карточка и нет признака «записано»: запись нужна', () => {
        expect(
            pendingCardNoteOf([analysis('10', '500'), marker('30', MARK)]),
        ).toEqual({ itemId: 500, markerId: '30', mark: MARK });
    });

    it('признак «записано» уже стоит — запись не нужна', () => {
        expect(
            pendingCardNoteOf([
                analysis('10', '500'),
                marker('30', { ...MARK, cardNoted: true }),
            ]),
        ).toBeNull();
    });

    it('карточки нет — записывать некуда', () => {
        expect(pendingCardNoteOf([marker('30', MARK)])).toBeNull();
    });

    it('пометки нет, она снята или не читается — запись не нужна', () => {
        const withCard = analysis('10', '500');

        expect(pendingCardNoteOf([withCard])).toBeNull();
        expect(
            pendingCardNoteOf([withCard, marker('30', MARK, 'superseded')]),
        ).toBeNull();
        expect(pendingCardNoteOf([withCard, marker('30', 'мусор')])).toBeNull();
    });
});
