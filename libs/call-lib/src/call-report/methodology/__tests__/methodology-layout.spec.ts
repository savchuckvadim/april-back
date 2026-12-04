import { CORE_CAPS } from '../core-caps.const';
import { evaluateMethodology } from '../methodology-evaluate';
import type { Methodology } from '../methodology.types';
import {
    PASS,
    WITH_GOAL,
    outcomeOf,
    raw,
    viewOf,
} from './methodology-layout.fixture';

describe('итог методики: раскладка «от цели»', () => {
    it('группа и бейдж пунктов, названия групп, блок цели — посчитан после правил', () => {
        const outcome = outcomeOf(WITH_GOAL);
        expect(
            outcome.checkpoints.map(item => [
                item.code,
                item.group,
                item.badge,
            ]),
        ).toEqual([
            ['pres.needs', 'needs', 'Потребности'],
            ['pres.demo_agreed', 'demo', 'Демонстрация'],
            ['pres.price_early', 'demo', undefined],
            ['pres.goal_min', undefined, undefined],
        ]);
        expect('badge' in outcome.checkpoints[2]).toBe(false);
        expect('group' in outcome.checkpoints[3]).toBe(false);
        expect(outcome.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        expect(outcome.goal).toEqual({
            title: 'Цель презентации',
            achieved: null,
            levels: [
                {
                    code: 'min',
                    title: 'Цель-минимум',
                    achieved: false,
                    criteria: [{ checkpoint: 'pres.demo_agreed', met: false }],
                    met: 0,
                    total: 1,
                },
            ],
            mainFailure: {
                level: 'min',
                criterion: 'pres.demo_agreed',
                text: 'Не выполнено: Пункт pres.demo_agreed',
                causes: [
                    {
                        checkpoint: 'pres.needs',
                        text: 'Не сделано: Пункт pres.needs',
                    },
                    {
                        checkpoint: 'pres.price_early',
                        text: 'Пункт pres.price_early',
                    },
                ],
                circumstances: false,
            },
        });
        // Счёт и статусы — прежние: проверки needs, demo и правило goal_min.
        expect(outcome).toMatchObject({
            checkpointsDone: 0,
            checkpointsTotal: 3,
            errorsFound: 1,
        });
    });

    it('спорный пункт — критерий не определён: уровень null, прокола нет', () => {
        const outcome = evaluateMethodology({
            view: viewOf('presentation'),
            methodology: WITH_GOAL,
            pass: {
                ...PASS,
                checkpoints: [raw('pres.demo_agreed', 'done')],
            },
            coreCaps: CORE_CAPS,
            norms: {},
            verification: {
                disputes: { 'pres.demo_agreed': ['wrong_speaker'] },
            },
        }).methodology;
        expect(outcome?.goal).toMatchObject({
            achieved: null,
            levels: [{ achieved: null, criteria: [{ met: null }] }],
            mainFailure: null,
        });
    });

    it('у типа без цели — цели нет; названия — только групп, чьи пункты вошли в итог', () => {
        const outcome = outcomeOf(WITH_GOAL, 'refine');
        expect('goal' in outcome).toBe(false);
        expect(outcome.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        const onlyNeeds = outcomeOf(
            {
                ...WITH_GOAL,
                checkpoints: WITH_GOAL.checkpoints.filter(
                    item => item.code !== 'pres.price_early',
                ),
            },
            'refine',
        );
        expect(onlyNeeds.groupTitles).toEqual({ needs: 'Потребности' });
    });

    it('только названия групп, без целей — группа и бейдж пунктов и названия есть, цели нет', () => {
        const titlesOnly: Methodology = {
            ...WITH_GOAL,
            goals: undefined,
        };
        const outcome = outcomeOf(titlesOnly);
        expect(outcome.checkpoints[0]).toMatchObject({
            group: 'needs',
            badge: 'Потребности',
        });
        expect(outcome.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        expect('goal' in outcome).toBe(false);
    });
});
