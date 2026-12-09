import {
    resolveAlertSignal,
    toSignalView,
} from '../services/call-report-alert-message.util';
import { toMethodologyView } from '../services/call-focus-methodology.util';

/**
 * Обрыв связи — не вина менеджера (26.11.2026): признак из разбора (исход
 * или сбой «связь прервалась») попадает и в проекцию для сигнала РОПу, и в
 * срез разбора для методики. Без обрыва проекции не меняются.
 */
const analysis = (overrides: Record<string, unknown> = {}) =>
    ({
        callType: 'presentation',
        riskFlags: [],
        needsFound: true,
        presentationDone: true,
        objections: [],
        sections: [],
        ...overrides,
    }) as never;

const lostByOutcome = { outcome: 'connection_lost' };
const lostByIssue = {
    outcome: 'refused',
    issues: [{ code: 'connection_lost', quote: 'и вот' }],
};
const notLost = { outcome: 'refused', issues: [{ code: 'telephony' }] };

const endedByClient = { outcome: 'postponed', endedBy: 'client' };

describe('toSignalView: признак прерванного разговора (cutShort)', () => {
    it('исход и сбой «связь прервалась» дают cutShort', () => {
        expect(toSignalView(analysis(lostByOutcome)).cutShort).toBe(true);
        expect(toSignalView(analysis(lostByIssue)).cutShort).toBe(true);
    });

    it('клиент закончил разговор по своим обстоятельствам (endedBy) — тоже cutShort, исход обычный', () => {
        const view = toSignalView(analysis(endedByClient));
        expect(view.cutShort).toBe(true);
        expect(view.outcome).toBe('postponed');
    });

    it('без обрыва и без признака поля в проекции нет', () => {
        expect(toSignalView(analysis(notLost))).not.toHaveProperty('cutShort');
        expect(toSignalView(analysis())).not.toHaveProperty('cutShort');
        expect(
            toSignalView(analysis({ outcome: 'postponed', endedBy: null })),
        ).not.toHaveProperty('cutShort');
    });

    it('тема возражения уходит в проекцию: «нет времени» при завершении клиентом — не сигнал', () => {
        const noTime = [
            {
                quote: 'Мне надо бежать',
                handled: false,
                outcome: 'disengaged',
                reaction: 'other',
                topic: 'no_time',
            },
        ];
        expect(
            toSignalView(analysis({ objections: noTime })).objections[0],
        ).toMatchObject({ topic: 'no_time' });
        expect(resolveAlertSignal(analysis({ objections: noTime }))?.kind).toBe(
            'objection_mishandled',
        );
        expect(
            resolveAlertSignal(
                analysis({ objections: noTime, ...endedByClient }),
            ),
        ).toBeNull();
    });

    it('уведомление РОПу: неотработанное возражение «клиент ушёл» при обрыве не сигнал', () => {
        const objections = [
            { quote: 'Дорого', handled: false, outcome: 'disengaged' },
        ];

        expect(resolveAlertSignal(analysis({ objections }))?.kind).toBe(
            'objection_mishandled',
        );
        expect(
            resolveAlertSignal(analysis({ objections, ...lostByOutcome })),
        ).toBeNull();
    });
});

describe('toMethodologyView: признак обрыва связи', () => {
    it('connectionLost — true при исходе или сбое, false — иначе', () => {
        expect(toMethodologyView(analysis(lostByOutcome)).connectionLost).toBe(
            true,
        );
        expect(toMethodologyView(analysis(lostByIssue)).connectionLost).toBe(
            true,
        );
        expect(toMethodologyView(analysis(notLost)).connectionLost).toBe(false);
        expect(toMethodologyView(analysis()).connectionLost).toBe(false);
    });

    it('клиент закончил разговор по своим обстоятельствам — факт методики connectionLost тоже true (isCallCutShort)', () => {
        expect(toMethodologyView(analysis(endedByClient)).connectionLost).toBe(
            true,
        );
        expect(
            toMethodologyView(analysis({ outcome: 'postponed', endedBy: null }))
                .connectionLost,
        ).toBe(false);
    });
});
