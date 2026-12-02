import { checkpointToneOf } from '../methodology-tone';

/**
 * Тон пункта для показа (правка ревью 02.12.2026): фронт красит по тону,
 * у ошибки «выполнен» — плохо.
 */
describe('checkpointToneOf', () => {
    it.each([
        ['done', undefined, 'good'],
        ['missed', undefined, 'bad'],
        ['not_applicable', undefined, 'neutral'],
        ['done', 'check', 'good'],
        ['missed', 'check', 'bad'],
        ['not_applicable', 'check', 'neutral'],
        ['done', 'error', 'bad'],
        ['missed', 'error', 'good'],
        ['not_applicable', 'error', 'neutral'],
    ] as const)('%s, вид %s → %s', (status, kind, tone) => {
        expect(checkpointToneOf(status, kind)).toBe(tone);
    });
});
