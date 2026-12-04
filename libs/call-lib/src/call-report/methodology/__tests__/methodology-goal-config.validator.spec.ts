import { parseMethodology } from '../methodology.validator';
import {
    GOAL,
    MAX_LEVEL,
    config,
    errorsOf,
    goal,
    goalErrorsOf,
    point,
} from './methodology-goal-validator.fixture';

describe('parseMethodology: fail, groupTitles и goals — разбор', () => {
    it('новые поля разбираются, лишние поля отбрасываются', () => {
        const result = parseMethodology(
            config({
                groupTitles: { needs: ' Потребности ', demo: 'Демонстрация' },
                goals: [
                    {
                        ...GOAL,
                        extra: 1,
                        levels: [{ ...MAX_LEVEL, extra: 2 }],
                        causes: [
                            {
                                criterion: 'pres.demo_agreed',
                                checkpoints: ['pres.needs'],
                                extra: 3,
                            },
                        ],
                    },
                ],
            }),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.checkpoints[0].fail).toBe('Не выяснил задачи');
        expect(result.value.groupTitles).toEqual({
            needs: 'Потребности',
            demo: 'Демонстрация',
        });
        expect(result.value.goals).toEqual([
            {
                types: ['presentation', 'refine'],
                title: 'Цель презентации',
                levels: [
                    {
                        code: 'max',
                        title: 'Цель-максимум',
                        text: 'Клиент готов к счёту',
                        checkpoint: 'pres.goal_max',
                    },
                ],
                causes: [
                    {
                        criterion: 'pres.demo_agreed',
                        checkpoints: ['pres.needs'],
                    },
                ],
            },
        ]);
    });

    it('конфиг без новых полей — без новых ключей; null и пусто — не задано', () => {
        const plain = parseMethodology(
            config({}, [point('pres.a'), point('pres.b', { fail: '  ' })]),
        );
        expect(plain.ok).toBe(true);
        if (!plain.ok) return;
        expect('groupTitles' in plain.value).toBe(false);
        expect('goals' in plain.value).toBe(false);
        for (const item of plain.value.checkpoints) {
            expect('fail' in item).toBe(false);
        }
        const empty = parseMethodology(config({ groupTitles: {}, goals: [] }));
        expect(empty.ok).toBe(true);
        if (!empty.ok) return;
        expect('groupTitles' in empty.value).toBe(false);
        expect('goals' in empty.value).toBe(false);
        expect(
            parseMethodology(config({ groupTitles: null, goals: null })).ok,
        ).toBe(true);
    });

    it('у уровня без описания и у цели без причин этих ключей нет', () => {
        const result = parseMethodology(
            config({
                goals: [
                    goal({
                        causes: undefined,
                        levels: [
                            {
                                code: 'min',
                                title: 'Минимум',
                                checkpoint: 'pres.demo_agreed',
                                text: '',
                            },
                        ],
                    }),
                ],
            }),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        const [parsed] = result.value.goals ?? [];
        expect('causes' in parsed).toBe(false);
        expect('text' in parsed.levels[0]).toBe(false);
    });
});

describe('parseMethodology: fail пункта', () => {
    it('длиннее 140 знаков или не строка — ошибка', () => {
        const message =
            'checkpoints[0].fail: формулировка «не сделано» — от 1 до 140 знаков';
        expect(
            errorsOf(config({}, [point('pres.a', { fail: 'а'.repeat(141) })])),
        ).toEqual([message]);
        expect(errorsOf(config({}, [point('pres.a', { fail: 5 })]))).toEqual([
            message,
        ]);
        expect(
            errorsOf(config({}, [point('pres.a', { fail: 'а'.repeat(140) })])),
        ).toEqual([]);
    });

    it('у пункта-ошибки запрещено', () => {
        expect(
            errorsOf(
                config({}, [
                    point('pres.a', { kind: 'error', fail: 'Не назвал цену' }),
                ]),
            ),
        ).toEqual([
            'checkpoints[0].fail: у пункта-ошибки формулировки «не сделано» нет — ошибку называет её название (title)',
        ]);
    });
});

describe('parseMethodology: groupTitles', () => {
    it('не объект — ошибка', () => {
        expect(errorsOf(config({ groupTitles: ['needs'] }))).toEqual([
            'groupTitles: нужен объект «код группы → название»',
        ]);
    });

    it('ключ без пунктов — ошибка; название длиннее 60 — ошибка', () => {
        expect(
            errorsOf(
                config({
                    groupTitles: { closing: 'Закрытие', demo: 'д'.repeat(61) },
                }),
            ),
        ).toEqual([
            'groupTitles.closing: группы «closing» нет ни у одного пункта',
            'groupTitles.demo: название группы — от 1 до 60 знаков',
        ]);
    });

    it('пустое или пробельное название — «не задано»: ключ отбрасывается без ошибки', () => {
        const result = parseMethodology(
            config({
                groupTitles: { needs: '  ', demo: 'Демонстрация', ghost: '' },
            }),
        );
        expect(result.ok).toBe(true);
        if (!result.ok) return;
        expect(result.value.groupTitles).toEqual({ demo: 'Демонстрация' });
        const allEmpty = parseMethodology(
            config({ groupTitles: { needs: '', demo: ' ' } }),
        );
        expect(allEmpty.ok).toBe(true);
        if (!allEmpty.ok) return;
        expect('groupTitles' in allEmpty.value).toBe(false);
    });
});

describe('parseMethodology: цели — список, типы, заголовок', () => {
    it('не список и цель не объект — ошибки', () => {
        expect(errorsOf(config({ goals: {} }))).toEqual([
            'goals: нужен список целей по типам звонков',
        ]);
        expect(errorsOf(config({ goals: ['цель'] }))).toEqual([
            'goals[0]: цель должна быть объектом',
        ]);
    });

    it('типы: непустой список из типов методики; тип — не больше чем в одной цели', () => {
        expect(goalErrorsOf({ types: [] })).toEqual([
            'goals[0].types: нужен непустой список типов звонков',
        ]);
        expect(goalErrorsOf({ types: ['presentation', 'call'] })).toEqual([
            'goals[0].types: тип «call» не входит в типы методики',
        ]);
        expect(
            errorsOf(
                config({
                    goals: [
                        goal(),
                        goal({ types: ['refine'], causes: undefined }),
                    ],
                }),
            ),
        ).toEqual([
            'goals[1].types: у типа «refine» уже есть цель goals[0] — у типа не больше одной цели',
        ]);
    });

    it('заголовок цели — от 1 до 80 знаков', () => {
        const message = 'goals[0].title: заголовок цели — от 1 до 80 знаков';
        expect(goalErrorsOf({ title: ' ' })).toEqual([message]);
        expect(goalErrorsOf({ title: 'ц'.repeat(81) })).toEqual([message]);
    });

    it('ошибки копятся все сразу — вместе с ошибками остального конфига', () => {
        const errors = errorsOf(
            config({
                title: '',
                groupTitles: { closing: 'Закрытие' },
                goals: [goal({ title: '' }), goal({ types: ['refine'] })],
            }),
        );
        expect(errors).toEqual(
            expect.arrayContaining([
                'title: нужно название методики',
                'groupTitles.closing: группы «closing» нет ни у одного пункта',
                'goals[0].title: заголовок цели — от 1 до 80 знаков',
                'goals[1].types: у типа «refine» уже есть цель goals[0] — у типа не больше одной цели',
            ]),
        );
        expect(errors).toHaveLength(4);
    });
});
