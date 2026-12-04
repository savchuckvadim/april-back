import { mapMethodology } from '../lib/analytics-lite.mapper';

/**
 * Неустойчивый пункт в лёгкой строке звонка (04.12.2026): ответы модели
 * разошлись — вердикта нет, точка несёт ту же пометку, что спорная: в
 * фильтрах списка разборов пункт — «не проверялся».
 */
describe('mapMethodology: неустойчивый пункт', () => {
    it('unstable — пометка disputed; без признака — точка прежняя', () => {
        const points = mapMethodology({
            methodology: {
                code: 'votes',
                checkpoints: [
                    { code: 'a', status: 'done', unstable: true },
                    { code: 'b', status: 'missed', excludedBy: 'e' },
                    { code: 'c', status: 'done', unstable: 'да' },
                ],
            },
        }).points;

        expect(points).toEqual([
            { code: 'a', status: 'done', disputed: true },
            { code: 'b', status: 'missed' },
            { code: 'c', status: 'done' },
        ]);
    });
});
