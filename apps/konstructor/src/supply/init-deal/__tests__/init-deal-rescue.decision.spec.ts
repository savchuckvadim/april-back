import {
    decideInitDealRescue,
    INIT_DEAL_RESCUE_BACKOFF_MINUTES,
    INIT_DEAL_RESCUE_MAX_ATTEMPTS,
    InitDealRescueCandidate,
    InitDealRescueThresholds,
    isDryRunNotified,
    nextInitDealRescueMarker,
} from '../lib/init-deal-rescue.decision';

const NOW = new Date('2026-12-01T12:00:00.000Z');
const minutesAgo = (minutes: number): Date =>
    new Date(NOW.getTime() - minutes * 60_000);

const thresholds: InitDealRescueThresholds = {
    now: NOW,
    graceMinutes: 15,
    lookbackHours: 72,
    maxAttempts: INIT_DEAL_RESCUE_MAX_ATTEMPTS,
    backoffMinutes: INIT_DEAL_RESCUE_BACKOFF_MINUTES,
};

const candidate = (
    over: Partial<InitDealRescueCandidate> = {},
): InitDealRescueCandidate => ({
    queuedAt: minutesAgo(30),
    done: false,
    manual: false,
    awaitingQueue: false,
    marker: null,
    ...over,
});

describe('decideInitDealRescue', () => {
    it('отправлена в очередь полчаса назад, сделка не заведена — перезапуск', () => {
        expect(decideInitDealRescue(candidate(), thresholds)).toEqual({
            action: 'dispatch',
            reason: 'stuck',
        });
    });

    it.each([
        ['done', { done: true }],
        ['no-marker', { queuedAt: null }],
        ['too-fresh', { queuedAt: minutesAgo(10) }],
        ['too-old', { queuedAt: minutesAgo(73 * 60) }],
        ['manual-check', { manual: true }],
        ['awaiting-queue', { awaitingQueue: true }],
    ] as const)('пропуск: %s', (reason, over) => {
        expect(decideInitDealRescue(candidate(over), thresholds)).toEqual({
            action: 'skip',
            reason,
        });
    });

    it('после первого перезапуска ждёт час', () => {
        const queuedAt = minutesAgo(120);
        const marker = {
            queuedAt: queuedAt.toISOString(),
            attempts: 1,
            lastAt: minutesAgo(40).toISOString(),
        };
        expect(
            decideInitDealRescue(candidate({ queuedAt, marker }), thresholds)
                .reason,
        ).toBe('backoff');
        expect(
            decideInitDealRescue(
                candidate({
                    queuedAt,
                    marker: { ...marker, lastAt: minutesAgo(61).toISOString() },
                }),
                thresholds,
            ).reason,
        ).toBe('stuck');
    });

    it('после третьего перезапуска — людям', () => {
        const queuedAt = minutesAgo(600);
        expect(
            decideInitDealRescue(
                candidate({
                    queuedAt,
                    marker: {
                        queuedAt: queuedAt.toISOString(),
                        attempts: 3,
                        lastAt: minutesAgo(500).toISOString(),
                    },
                }),
                thresholds,
            ).reason,
        ).toBe('attempts-exhausted');
    });

    it('свежая отметка робота начинает счёт заново', () => {
        const old = minutesAgo(600);
        expect(
            decideInitDealRescue(
                candidate({
                    queuedAt: minutesAgo(30),
                    marker: {
                        queuedAt: old.toISOString(),
                        attempts: 3,
                        lastAt: minutesAgo(500).toISOString(),
                    },
                }),
                thresholds,
            ).reason,
        ).toBe('stuck');
    });
});

describe('nextInitDealRescueMarker', () => {
    it('перезапуск считает попытку, холостой ход — нет', () => {
        const queuedAt = minutesAgo(30);
        const first = nextInitDealRescueMarker(null, queuedAt, NOW, false);
        expect(first).toEqual({
            queuedAt: queuedAt.toISOString(),
            attempts: 1,
            lastAt: NOW.toISOString(),
        });
        const dry = nextInitDealRescueMarker(null, queuedAt, NOW, true);
        expect(dry.attempts).toBe(0);
        expect(isDryRunNotified(dry, queuedAt)).toBe(true);
        expect(isDryRunNotified(dry, minutesAgo(5))).toBe(false);
    });
});
