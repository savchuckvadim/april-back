import { readAnalysisTexts } from '../use-cases/analysis-preview-texts.util';

/**
 * Неустойчивый пункт в текстах проверки разбора (04.12.2026): ответы модели
 * разошлись — «не определить: ответы разошлись», не статус первой попытки.
 */
describe('buildAnalysisPreviewTexts: неустойчивый пункт', () => {
    it('подпись «не определить: ответы разошлись» вместо «выполнен»', () => {
        expect(
            readAnalysisTexts({
                methodology: {
                    checkpoints: [
                        {
                            title: 'Спросил про систему',
                            status: 'done',
                            unstable: true,
                        },
                        { title: 'Назвал цену', status: 'done' },
                    ],
                },
            }).methodology?.checkpoints.map(item => item.status),
        ).toEqual(['не определить: ответы разошлись', 'выполнен']);
    });
});
