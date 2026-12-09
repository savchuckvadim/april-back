import { hasManagerSignal, signalViewOf } from '../steps/sanity.signal';

/**
 * Обрыв связи — не вина менеджера (26.11.2026): строка шины с отмеченным
 * обрывом (исход или сбой «связь прервалась» в report) считается тем же
 * правилом сигнала, что пульс и уведомление РОПу, — без «дверь закрыта» и
 * без причины «клиент ушёл». Чужая форма report не роняет панель.
 */
const row = (report: unknown): Record<string, unknown> => ({
    riskFlags: ['door_closed'],
    riskEvidence: [{ flag: 'door_closed', quote: 'Ладно, до свидания' }],
    objections: [],
    sections: [],
    report,
});

describe('signalViewOf: признак прерванного разговора (cutShort) в строке шины', () => {
    it('исход «связь прервалась» и сбой «связь прервалась» дают cutShort', () => {
        expect(
            signalViewOf(row({ outcome: 'connection_lost', issues: [] }))
                .cutShort,
        ).toBe(true);
        expect(
            signalViewOf(
                row({
                    outcome: 'postponed',
                    issues: [{ code: 'connection_lost', quote: null }],
                }),
            ).cutShort,
        ).toBe(true);
    });

    it('клиент закончил разговор по своим обстоятельствам (report.endedBy) — тоже cutShort', () => {
        expect(
            signalViewOf(row({ outcome: 'postponed', endedBy: 'client' }))
                .cutShort,
        ).toBe(true);
    });

    it('без обрыва, без report и при чужой форме report признака нет', () => {
        for (const report of [
            { outcome: 'refused', issues: [{ code: 'telephony' }] },
            { outcome: 'postponed', endedBy: null },
            { outcome: 'postponed', endedBy: 7 },
            undefined,
            null,
            'мусор',
            { issues: 'не список' },
        ]) {
            expect(signalViewOf(row(report))).not.toHaveProperty('cutShort');
        }
    });

    it('тема возражения переносится в проекцию; чужая форма — null', () => {
        const view = signalViewOf({
            ...row(undefined),
            objections: [{ quote: 'Некогда', topic: 'no_time' }, { topic: 5 }],
        });
        expect(view.objections.map(item => item.topic)).toEqual([
            'no_time',
            null,
        ]);
    });
});

describe('hasManagerSignal: «дверь закрыта» при прерванном разговоре', () => {
    it('без обрыва флаг с цитатой — сигнал, при обрыве и при завершении клиентом — нет', () => {
        expect(hasManagerSignal(row({ outcome: 'refused' }))).toBe(true);
        expect(hasManagerSignal(row({ outcome: 'connection_lost' }))).toBe(
            false,
        );
        expect(
            hasManagerSignal(row({ outcome: 'postponed', endedBy: 'client' })),
        ).toBe(false);
    });
});
