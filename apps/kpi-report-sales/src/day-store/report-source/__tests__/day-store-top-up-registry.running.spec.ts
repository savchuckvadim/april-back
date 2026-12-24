import { DAY_STORE_SYNC_OUTCOME } from '../../lib/day-store-sync.types';
import { DayStoreTopUpRegistry } from '../../services/day-store-top-up-registry.service';
import { DayStoreTopUpFlights } from '../day-store-top-up-flights';

/** «Идёт ли дочитка портала» — по ней фон дайджеста уступает дорогу. */

const DOMAIN = 'april-garant.bitrix24.ru';
const OTHER = 'gsirk.bitrix24.ru';
const done = { day: '2026-12-22', outcome: DAY_STORE_SYNC_OUTCOME.ok, rows: 1 };

/** Дочитка, которую завершают вручную. */
const manual = () => {
    let finish: () => void = () => undefined;
    const topUp = jest.fn(
        () =>
            new Promise<typeof done>(resolve => {
                finish = () => resolve(done);
            }),
    );
    return { topUp, finish: () => finish() };
};

describe('DayStoreTopUpFlights.isRunning', () => {
    it('идёт только пока полёт портала не закончился', async () => {
        const { topUp, finish } = manual();
        const flights = new DayStoreTopUpFlights('дочитка', topUp, {
            warn: jest.fn(),
        });
        expect(flights.isRunning(DOMAIN)).toBe(false);

        const flight = flights.start(DOMAIN);
        expect(flights.isRunning(DOMAIN)).toBe(true);
        expect(flights.isRunning(OTHER)).toBe(false);

        finish();
        await flight;
        expect(flights.isRunning(DOMAIN)).toBe(false);
    });
});

describe('DayStoreTopUpRegistry.hasRunning', () => {
    it('виден полёт любого вида — и записей, и звонков; по другому порталу — нет', async () => {
        const events = manual();
        const calls = manual();
        const registry = new DayStoreTopUpRegistry(
            { topUp: events.topUp } as never,
            { topUp: calls.topUp } as never,
        );
        expect(registry.hasRunning(DOMAIN)).toBe(false);

        const eventsFlight = registry.of('events').start(DOMAIN);
        expect(registry.hasRunning(DOMAIN)).toBe(true);
        expect(registry.hasRunning(OTHER)).toBe(false);
        events.finish();
        await eventsFlight;
        expect(registry.hasRunning(DOMAIN)).toBe(false);

        const callsFlight = registry.of('calls').start(DOMAIN);
        expect(registry.hasRunning(DOMAIN)).toBe(true);
        calls.finish();
        await callsFlight;
        expect(registry.hasRunning(DOMAIN)).toBe(false);
    });
});
