import { parseMethodology } from '../methodology.validator';

/** Пункт презентации и уточнения с заданными полями. */
const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation', 'refine'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const CHECKPOINTS: Record<string, unknown>[] = [
    point('pres.needs', { group: 'needs', fail: 'Не выяснил задачи' }),
    point('pres.price_early', { kind: 'error', group: 'demo' }),
    point('pres.demo_agreed', { group: 'demo' }),
    point('pres.client_ready', { subject: 'client' }),
    point('pres.presentation_only', { types: ['presentation'] }),
    point('pres.refine_only', { types: ['refine'] }),
    point('pres.goal_max', {
        evidence: 'fact',
        rule: [
            { op: 'checkpoint_done', checkpoint: 'pres.client_ready' },
            { op: 'checkpoint_done', checkpoint: 'pres.demo_agreed' },
        ],
    }),
    point('pres.rule_fact', {
        evidence: 'fact',
        rule: [
            { op: 'checkpoint_done', checkpoint: 'pres.needs' },
            { op: 'is', field: 'needsFound', value: true },
        ],
    }),
];

const GOAL: Record<string, unknown> = {
    types: ['presentation', 'refine'],
    title: 'Цель презентации',
    levels: [
        {
            code: 'max',
            title: 'Цель-максимум',
            text: 'Клиент готов к счёту',
            checkpoint: 'pres.goal_max',
        },
        { code: 'min', title: 'Цель-минимум', checkpoint: 'pres.demo_agreed' },
    ],
    causes: [
        {
            criterion: 'pres.demo_agreed',
            checkpoints: ['pres.needs', 'pres.price_early'],
        },
    ],
};

const config = (
    over: Record<string, unknown> = {},
    checkpoints: Record<string, unknown>[] = CHECKPOINTS,
): Record<string, unknown> => ({
    code: 'goal-test',
    title: 'Разбор от цели',
    version: '1.0.0',
    types: ['presentation', 'refine', 'cold'],
    checkpoints,
    ...over,
});

const errorsOf = (input: unknown): string[] => {
    const result = parseMethodology(input);
    return result.ok ? [] : result.errors;
};

/** Цель с подменой полей. */
const goal = (over: Record<string, unknown> = {}) => ({ ...GOAL, ...over });

/** Уровни цели с подменой полей второго уровня. */
const withMinLevel = (over: Record<string, unknown>) =>
    goal({
        levels: [
            (GOAL.levels as Record<string, unknown>[])[0],
            {
                code: 'min',
                title: 'Цель-минимум',
                checkpoint: 'pres.demo_agreed',
                ...over,
            },
        ],
    });

describe('parseMethodology: fail, groupTitles и goals — разбор', () => {
    it('новые поля разбираются, лишние поля отбрасываются', () => {
        const result = parseMethodology(
            config({
                groupTitles: { needs: ' Потребности ', demo: 'Демонстрация' },
                goals: [
                    {
                        ...GOAL,
                        extra: 1,
                        levels: [
                            {
                                ...(
                                    GOAL.levels as Record<string, unknown>[]
                                )[0],
                                extra: 2,
                            },
                        ],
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
        expect(
            errorsOf(config({}, [point('pres.a', { fail: 'а'.repeat(141) })])),
        ).toEqual([
            'checkpoints[0].fail: формулировка «не сделано» — от 1 до 140 знаков',
        ]);
        expect(errorsOf(config({}, [point('pres.a', { fail: 5 })]))).toEqual([
            'checkpoints[0].fail: формулировка «не сделано» — от 1 до 140 знаков',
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

    it('ключ без пунктов — ошибка; название пустое или длиннее 60 — ошибка', () => {
        expect(
            errorsOf(
                config({
                    groupTitles: {
                        closing: 'Закрытие',
                        needs: '',
                        demo: 'д'.repeat(61),
                    },
                }),
            ),
        ).toEqual([
            'groupTitles.closing: группы «closing» нет ни у одного пункта',
            'groupTitles.needs: название группы — от 1 до 60 знаков',
            'groupTitles.demo: название группы — от 1 до 60 знаков',
        ]);
    });
});

describe('parseMethodology: goals', () => {
    it('не список и цель не объект — ошибки', () => {
        expect(errorsOf(config({ goals: {} }))).toEqual([
            'goals: нужен список целей по типам звонков',
        ]);
        expect(errorsOf(config({ goals: ['цель'] }))).toEqual([
            'goals[0]: цель должна быть объектом',
        ]);
    });

    it('типы: непустой список из типов методики; тип — не больше чем в одной цели', () => {
        expect(errorsOf(config({ goals: [goal({ types: [] })] }))).toEqual([
            'goals[0].types: нужен непустой список типов звонков',
        ]);
        expect(
            errorsOf(
                config({ goals: [goal({ types: ['presentation', 'call'] })] }),
            ),
        ).toEqual(['goals[0].types: тип «call» не входит в типы методики']);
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
        expect(errorsOf(config({ goals: [goal({ title: ' ' })] }))).toEqual([
            'goals[0].title: заголовок цели — от 1 до 80 знаков',
        ]);
        expect(
            errorsOf(config({ goals: [goal({ title: 'ц'.repeat(81) })] })),
        ).toEqual(['goals[0].title: заголовок цели — от 1 до 80 знаков']);
    });

    it('уровней от 1 до 3', () => {
        const level = {
            code: 'min',
            title: 'Минимум',
            checkpoint: 'pres.demo_agreed',
        };
        expect(
            errorsOf(
                config({ goals: [goal({ levels: [], causes: undefined })] }),
            ),
        ).toEqual(['goals[0].levels: нужен список уровней — от 1 до 3']);
        expect(
            errorsOf(
                config({
                    goals: [
                        goal({
                            causes: undefined,
                            levels: ['a', 'b', 'c', 'd'].map(code => ({
                                ...level,
                                code,
                            })),
                        }),
                    ],
                }),
            ),
        ).toEqual(['goals[0].levels: нужен список уровней — от 1 до 3']);
    });

    it('код уровня — по правилам кода группы и уникален внутри цели; название и описание — в пределах', () => {
        expect(
            errorsOf(
                config({
                    goals: [
                        withMinLevel({
                            code: 'Мин',
                            title: '',
                            text: 'т'.repeat(201),
                        }),
                    ],
                }),
            ),
        ).toEqual([
            'goals[0].levels[1].code: код уровня — латиница, цифры, точка, подчёркивание, дефис',
            'goals[0].levels[1].title: название уровня — от 1 до 60 знаков',
            'goals[0].levels[1].text: уровень словами клиента — от 1 до 200 знаков',
        ]);
        expect(
            errorsOf(config({ goals: [withMinLevel({ code: 'max' })] })),
        ).toEqual(['goals[0].levels[1].code: уровень «max» повторяется']);
        expect(
            errorsOf(
                config({ goals: [withMinLevel({ title: 'у'.repeat(61) })] }),
            ),
        ).toEqual([
            'goals[0].levels[1].title: название уровня — от 1 до 60 знаков',
        ]);
    });

    it('пункт уровня существует, не ошибка, относится ко всем типам цели', () => {
        expect(
            errorsOf(config({ goals: [withMinLevel({ checkpoint: '' })] })),
        ).toEqual(['goals[0].levels[1].checkpoint: нужен код пункта уровня']);
        expect(
            errorsOf(
                config({
                    goals: [withMinLevel({ checkpoint: 'pres.unknown' })],
                }),
            ),
        ).toContain(
            'goals[0].levels[1].checkpoint: пункт «pres.unknown» не найден среди пунктов методики',
        );
        expect(
            errorsOf(
                config({
                    goals: [withMinLevel({ checkpoint: 'pres.price_early' })],
                }),
            ),
        ).toContain(
            'goals[0].levels[1].checkpoint: «pres.price_early» — пункт-ошибка; уровень цели достигается выполненной проверкой',
        );
        expect(
            errorsOf(
                config({
                    goals: [
                        withMinLevel({ checkpoint: 'pres.presentation_only' }),
                    ],
                }),
            ),
        ).toContain(
            'goals[0].levels[1].checkpoint: пункт «pres.presentation_only» не относится к типу «refine» — пункт уровня должен относиться ко всем типам цели',
        );
    });

    it('у пункта-правила уровня все условия — checkpoint_done', () => {
        expect(
            errorsOf(
                config({
                    goals: [withMinLevel({ checkpoint: 'pres.rule_fact' })],
                }),
            ),
        ).toContain(
            'goals[0].levels[1].checkpoint: у правила пункта «pres.rule_fact» условие [1] — is; критерии уровня — только условия checkpoint_done',
        );
    });

    it('causes: критерий одного из уровней этой цели, без повторов', () => {
        expect(errorsOf(config({ goals: [goal({ causes: {} })] }))).toEqual([
            'goals[0].causes: нужен список причин по критериям',
        ]);
        expect(
            errorsOf(
                config({
                    goals: [
                        goal({
                            causes: [
                                'x',
                                { checkpoints: ['pres.needs'] },
                                {
                                    criterion: 'pres.needs',
                                    checkpoints: ['pres.price_early'],
                                },
                                {
                                    criterion: 'pres.client_ready',
                                    checkpoints: ['pres.needs'],
                                },
                                {
                                    criterion: 'pres.client_ready',
                                    checkpoints: ['pres.price_early'],
                                },
                            ],
                        }),
                    ],
                }),
            ),
        ).toEqual([
            'goals[0].causes[0]: запись причин должна быть объектом',
            'goals[0].causes[1].criterion: нужен код пункта-критерия',
            'goals[0].causes[2].criterion: «pres.needs» — не критерий ни одного уровня этой цели',
            'goals[0].causes[4].criterion: причины критерия «pres.client_ready» уже заданы — одна запись на критерий',
        ]);
    });

    it('causes.checkpoints: 1–12 существующих пунктов без повторов, не сам критерий, относятся хотя бы к одному типу цели', () => {
        const causesOf = (checkpoints: unknown) =>
            errorsOf(
                config({
                    goals: [
                        goal({
                            types: ['presentation'],
                            causes: [
                                { criterion: 'pres.demo_agreed', checkpoints },
                            ],
                        }),
                    ],
                }),
            );
        expect(causesOf([])).toEqual([
            'goals[0].causes[0].checkpoints: нужен список пунктов-причин — от 1 до 12',
        ]);
        expect(
            causesOf(Array.from({ length: 13 }, (_, index) => `p${index}`)),
        ).toEqual([
            'goals[0].causes[0].checkpoints: нужен список пунктов-причин — от 1 до 12',
        ]);
        expect(
            causesOf([
                '',
                'pres.unknown',
                'pres.demo_agreed',
                'pres.needs',
                'pres.needs',
                'pres.refine_only',
            ]),
        ).toEqual([
            'goals[0].causes[0].checkpoints[0]: нужен код пункта-причины',
            'goals[0].causes[0].checkpoints[1]: пункт «pres.unknown» не найден среди пунктов методики',
            'goals[0].causes[0].checkpoints[2]: «pres.demo_agreed» — сам критерий, причиной себе он быть не может',
            'goals[0].causes[0].checkpoints[4]: пункт «pres.needs» повторяется',
            'goals[0].causes[0].checkpoints[5]: пункт «pres.refine_only» не относится ни к одному типу цели',
        ]);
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
