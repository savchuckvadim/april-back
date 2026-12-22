import {
    CALL_CLASS,
    getCallContext,
    runAsInteractive,
    type CallContext,
} from '@lib/core/call-context';
import { DAY_STORE_REPORT_TOP_UP_CALL_SOURCE } from '../../constants/day-store.const';
import {
    DAY_STORE_SYNC_OUTCOME,
    type DayStoreDayResult,
} from '../../lib/day-store-sync.types';
import { DayStoreTopUpRegistry } from '../../services/day-store-top-up-registry.service';
import { DayStoreReadinessGate } from '../day-store-readiness.gate';
import { DayStoreTopUpFlights } from '../day-store-top-up-flights';

const DOMAIN = 'april-garant.bitrix24.ru';
const NOW = new Date('2026-12-14T12:00:00Z');
const TODAY = '2026-12-14';
const INTERACTIVE = { requestTimeoutMs: 120_000 };

const ok = (): DayStoreDayResult => ({
    day: TODAY,
    outcome: DAY_STORE_SYNC_OUTCOME.ok,
    rows: 1,
});

/** Дочитка, запоминающая класс вызова, в котором её запустили. */
const recordingLaunch = () => {
    const seen: CallContext[] = [];
    const launch = jest.fn((): Promise<DayStoreDayResult> => {
        seen.push({ ...getCallContext() });
        return Promise.resolve(ok());
    });
    return { seen, launch };
};

describe('дочитка, запущенная отчётом, — всегда фон', () => {
    it('отчёт интерактивный — дочитка всё равно фоновая, без таймаута отчёта', async () => {
        const { seen, launch } = recordingLaunch();
        const flights = new DayStoreTopUpFlights('дочитка', launch, {
            warn: jest.fn(),
        });

        await runAsInteractive(
            'queue:report',
            () => flights.within(DOMAIN, 20_000),
            INTERACTIVE,
        );

        expect(seen).toEqual([
            {
                callClass: CALL_CLASS.background,
                source: DAY_STORE_REPORT_TOP_UP_CALL_SOURCE,
            },
        ]);
    });

    it('сам отчёт после запуска дочитки остаётся интерактивным', async () => {
        const { launch } = recordingLaunch();
        const flights = new DayStoreTopUpFlights('дочитка', launch, {
            warn: jest.fn(),
        });

        const after = await runAsInteractive(
            'queue:report',
            async () => {
                await flights.within(DOMAIN, 20_000);
                return { ...getCallContext() };
            },
            INTERACTIVE,
        );

        expect(after).toEqual({
            callClass: CALL_CLASS.interactive,
            source: 'queue:report',
            requestTimeoutMs: 120_000,
        });
    });

    it('ворота: дочитка в фоне (удачная 5–15 минут назад) и с ожиданием — обе фоновые', async () => {
        const seen: CallContext[] = [];
        const topUp = jest.fn((): Promise<DayStoreDayResult> => {
            seen.push({ ...getCallContext() });
            return Promise.resolve(ok());
        });
        const attemptAt = (minutesAgo: number) => ({
            attemptedAt: new Date(NOW.getTime() - minutesAgo * 60_000),
        });
        const findDay = jest.fn(
            (_portal: bigint, _day: string, source: string) =>
                Promise.resolve(source === 'topup' ? attemptAt(10) : null),
        );
        const gate = new DayStoreReadinessGate(
            { requirePortalId: () => Promise.resolve(1n) } as never,
            { listRange: () => Promise.resolve([]), findDay } as never,
            new DayStoreTopUpRegistry({ topUp } as never, { topUp } as never),
            { holder: () => Promise.resolve(null) } as never,
        );
        const input = {
            domain: DOMAIN,
            kind: 'events' as const,
            from: TODAY,
            to: TODAY,
            historyDays: 0,
            now: NOW,
            asker: 'report' as const,
        };

        await runAsInteractive(
            'queue:report',
            () => gate.prepare(input),
            INTERACTIVE,
        );
        // Фоновая дочитка первого отчёта доходит — второй ставит свою.
        await new Promise(resolve => setImmediate(resolve));
        findDay.mockResolvedValue(null);
        await runAsInteractive(
            'queue:report',
            () => gate.prepare(input),
            INTERACTIVE,
        );

        expect(topUp).toHaveBeenCalledTimes(2);
        expect(seen.map(context => context.callClass)).toEqual([
            CALL_CLASS.background,
            CALL_CLASS.background,
        ]);
        expect(
            seen.every(context => context.requestTimeoutMs === undefined),
        ).toBe(true);
    });
});
