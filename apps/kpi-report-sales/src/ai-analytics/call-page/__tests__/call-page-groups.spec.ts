import {
    GOAL_CHECKPOINTS,
    GOAL_OUTCOME,
    goalAnalysis,
    methodologyOf,
    rowOf,
} from './call-page-goal.fixture';

/**
 * Группы пунктов и бейджи на странице звонка (раскладка «от цели»,
 * 03.12.2026): порядок групп, названия, когда поля groups нет.
 */
describe('страница звонка: группы и бейджи пунктов', () => {
    it('группы — в порядке первого появления пунктов; без названия — null', () => {
        const methodology = methodologyOf(goalAnalysis());
        expect(methodology.groups).toEqual([
            { code: 'needs', title: 'Потребности' },
            { code: 'demo', title: 'Демонстрация' },
            { code: 'closing', title: null },
        ]);
        expect(
            rowOf(methodology, 'Выяснил рабочие задачи клиента'),
        ).toMatchObject({
            group: 'needs',
            badge: 'Задачи клиента',
        });
        expect('group' in rowOf(methodology, 'Клиент согласился на счёт')).toBe(
            false,
        );
        expect('badge' in rowOf(methodology, 'Назвал цену до показа')).toBe(
            false,
        );
    });

    it('ни у одной группы пунктов звонка нет названия — поля groups нет, группа и бейдж у пунктов остаются', () => {
        const untitled = methodologyOf(
            goalAnalysis({ groupTitles: undefined }),
        );
        expect('groups' in untitled).toBe(false);
        expect(rowOf(untitled, 'Выяснил рабочие задачи клиента')).toMatchObject(
            { group: 'needs', badge: 'Задачи клиента' },
        );
        // Название есть только у группы, которой среди пунктов звонка нет.
        const foreign = methodologyOf(
            goalAnalysis({ groupTitles: { other: 'Другая группа' } }),
        );
        expect('groups' in foreign).toBe(false);
    });

    it('групп нет — поля groups нет; цель есть и без групп', () => {
        const methodology = methodologyOf(
            goalAnalysis({
                checkpoints: GOAL_CHECKPOINTS.map(item => ({
                    ...item,
                    group: undefined,
                })),
            }),
        );
        expect('groups' in methodology).toBe(false);
        expect(methodology.goal).toBeDefined();
    });

    it('старый разбор без цели и групп — полей goal и groups нет, пункты без группы и бейджа', () => {
        const methodology = methodologyOf(
            goalAnalysis({
                groupTitles: undefined,
                goal: undefined,
                checkpoints: GOAL_CHECKPOINTS.map(item => ({
                    ...item,
                    code: undefined,
                    group: undefined,
                    badge: undefined,
                })),
            }),
        );
        expect(Object.keys(methodology)).toEqual(
            expect.not.arrayContaining(['goal', 'groups']),
        );
        for (const row of methodology.checkpoints) {
            expect(Object.keys(row)).toEqual(
                expect.not.arrayContaining(['group', 'badge']),
            );
        }
    });

    it('битая цель (нет уровней) — блока цели нет', () => {
        const methodology = methodologyOf(
            goalAnalysis({ goal: { ...GOAL_OUTCOME, levels: [] } }),
        );
        expect('goal' in methodology).toBe(false);
    });
});
