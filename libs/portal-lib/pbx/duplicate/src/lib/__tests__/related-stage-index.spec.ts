import {
    buildRelatedStageIndex,
    resolveRelatedStage,
} from '../related-stage-index';

const stage = (bitrixId: string, title: string) => ({
    bitrixId,
    code: bitrixId.toLowerCase(),
    title,
    name: title,
    color: '#39A8EF',
});

const index = buildRelatedStageIndex([
    {
        bitrixId: '5',
        code: 'sales_base',
        title: 'ОП Основная',
        name: 'ОП Основная',
        stages: [stage('NEW', 'Новая'), stage('PRESENTATION', 'Презентация')],
    },
    {
        bitrixId: '9',
        code: 'sales_presentation',
        title: 'Презентации',
        name: 'Презентации',
        stages: [stage('C9:PENDING', 'Перенос')],
    },
]);

describe('стадии сделок графа клиента', () => {
    it('стадия из слепка — с кодом воронки, позицией и цветом', () => {
        expect(resolveRelatedStage(index, 'C5:PRESENTATION', '5')).toEqual({
            bitrixId: 'C5:PRESENTATION',
            code: 'presentation',
            title: 'Презентация',
            color: '#39A8EF',
            categoryCode: 'sales_base',
            categoryTitle: 'ОП Основная',
            order: 1,
            total: 2,
        });
    });

    it('стадия в слепке полным STAGE_ID — префикс второй раз не клеится', () => {
        expect(resolveRelatedStage(index, 'C9:PENDING', '9').title).toBe(
            'Перенос',
        );
    });

    it('стадии нет в слепке — воронка всё равно по CATEGORY_ID', () => {
        expect(resolveRelatedStage(index, 'C5:REFINE', '5')).toEqual({
            bitrixId: 'C5:REFINE',
            categoryCode: 'sales_base',
            categoryTitle: 'ОП Основная',
        });
    });

    it('CATEGORY_ID не пришёл — воронка из префикса STAGE_ID', () => {
        expect(
            resolveRelatedStage(index, 'C5:REFINE', undefined).categoryCode,
        ).toBe('sales_base');
    });

    it('воронки нет в слепке — только сырой STAGE_ID', () => {
        expect(resolveRelatedStage(index, 'C3:NEW', '3')).toEqual({
            bitrixId: 'C3:NEW',
        });
    });
});
