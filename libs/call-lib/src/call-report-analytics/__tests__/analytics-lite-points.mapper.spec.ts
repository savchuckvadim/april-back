import { mapMethodology } from '../lib/analytics-lite.mapper';

/**
 * Пункты методики в лёгкой строке звонка: вид пункта-ошибки и пометка
 * «спорно» переходят в точку (02.12.2026) — список разборов по ним решает,
 * считать ли статус; у обычного пункта точка прежняя.
 */
describe('mapMethodology: пункты методики', () => {
    it('ошибка несёт вид, спорный — пометку; прежний пункт — только код и статус', () => {
        const points = mapMethodology({
            methodology: {
                code: 'verify',
                checkpoints: [
                    { code: 'a', status: 'done' },
                    { code: 'b', status: 'done', kind: 'error' },
                    { code: 'c', status: 'done', disputed: true },
                    {
                        code: 'd',
                        status: 'done',
                        kind: 'error',
                        disputed: true,
                    },
                    {
                        code: 'e',
                        status: 'missed',
                        kind: 'check',
                        disputed: 'да',
                    },
                ],
            },
        }).points;

        expect(points).toEqual([
            { code: 'a', status: 'done' },
            { code: 'b', status: 'done', kind: 'error' },
            { code: 'c', status: 'done', disputed: true },
            { code: 'd', status: 'done', kind: 'error', disputed: true },
            { code: 'e', status: 'missed' },
        ]);
    });
});
