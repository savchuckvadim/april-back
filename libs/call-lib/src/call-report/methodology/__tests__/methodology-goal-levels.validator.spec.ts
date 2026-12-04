import {
    goal,
    goalErrorsOf,
    withMinLevel,
} from './methodology-goal-validator.fixture';

const LEVEL = { code: 'min', title: 'Минимум', checkpoint: 'pres.demo_agreed' };

/** Ошибки конфига с подменой второго уровня цели. */
const minLevelErrorsOf = (over: Record<string, unknown>): string[] =>
    goalErrorsOf(withMinLevel(over));

describe('parseMethodology: уровни цели', () => {
    it('уровней от 1 до 3', () => {
        const message = 'goals[0].levels: нужен список уровней — от 1 до 3';
        expect(goalErrorsOf({ levels: [], causes: undefined })).toEqual([
            message,
        ]);
        expect(
            goalErrorsOf({
                causes: undefined,
                levels: ['a', 'b', 'c', 'd'].map(code => ({ ...LEVEL, code })),
            }),
        ).toEqual([message]);
    });

    it('код уровня — по шаблону кода группы и уникален внутри цели; название и описание — в пределах', () => {
        expect(
            minLevelErrorsOf({
                code: 'Мин',
                title: '',
                text: 'т'.repeat(201),
            }),
        ).toEqual([
            'goals[0].levels[1].code: код уровня — строчные латинские буквы, цифры, точка, подчёркивание, дефис; первым символом буква',
            'goals[0].levels[1].title: название уровня — от 1 до 60 знаков',
            'goals[0].levels[1].text: уровень словами клиента — от 1 до 200 знаков',
        ]);
        expect(minLevelErrorsOf({ code: 'max' })).toEqual([
            'goals[0].levels[1].code: уровень «max» повторяется',
        ]);
        expect(minLevelErrorsOf({ title: 'у'.repeat(61) })).toEqual([
            'goals[0].levels[1].title: название уровня — от 1 до 60 знаков',
        ]);
        expect(minLevelErrorsOf({ code: 'min_1.a-b' })).toEqual([]);
    });

    it('пункт уровня существует, не ошибка, относится ко всем типам цели', () => {
        expect(minLevelErrorsOf({ checkpoint: '' })).toEqual([
            'goals[0].levels[1].checkpoint: нужен код пункта уровня',
        ]);
        expect(minLevelErrorsOf({ checkpoint: 'pres.unknown' })).toContain(
            'goals[0].levels[1].checkpoint: пункт «pres.unknown» не найден среди пунктов методики',
        );
        expect(minLevelErrorsOf({ checkpoint: 'pres.price_early' })).toContain(
            'goals[0].levels[1].checkpoint: «pres.price_early» — пункт-ошибка; уровень цели достигается выполненной проверкой',
        );
        expect(
            minLevelErrorsOf({ checkpoint: 'pres.presentation_only' }),
        ).toContain(
            'goals[0].levels[1].checkpoint: пункт «pres.presentation_only» не относится к типу «refine» — пункт уровня должен относиться ко всем типам цели',
        );
    });

    it('у пункта-правила уровня все условия — checkpoint_done', () => {
        expect(minLevelErrorsOf({ checkpoint: 'pres.rule_fact' })).toContain(
            'goals[0].levels[1].checkpoint: у правила пункта «pres.rule_fact» условие [1] — is; критерии уровня — только условия checkpoint_done',
        );
    });

    it('критерий уровня-правила — пункт-ошибка — ошибка с тем же текстом, что у пункта уровня', () => {
        expect(
            minLevelErrorsOf({ checkpoint: 'pres.goal_error_criterion' }),
        ).toEqual([
            'goals[0].levels[1].checkpoint: «pres.price_early» — пункт-ошибка; уровень цели достигается выполненной проверкой',
        ]);
    });

    it('критерий уровня-правила не относится ко всем типам цели — ошибка с тем же текстом', () => {
        expect(
            minLevelErrorsOf({ checkpoint: 'pres.goal_type_criterion' }),
        ).toEqual([
            'goals[0].levels[1].checkpoint: пункт «pres.presentation_only» не относится к типу «refine» — пункт уровня должен относиться ко всем типам цели',
        ]);
        // У цели одной презентации тот же уровень допустим.
        expect(
            goalErrorsOf(
                goal({
                    types: ['presentation'],
                    causes: undefined,
                    levels: [
                        { ...LEVEL, checkpoint: 'pres.goal_type_criterion' },
                    ],
                }),
            ),
        ).toEqual([]);
    });
});

describe('parseMethodology: причины по критериям', () => {
    it('causes: критерий одного из уровней этой цели, без повторов', () => {
        expect(goalErrorsOf({ causes: {} })).toEqual([
            'goals[0].causes: нужен список причин по критериям',
        ]);
        expect(
            goalErrorsOf({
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
        ).toEqual([
            'goals[0].causes[0]: запись причин должна быть объектом',
            'goals[0].causes[1].criterion: нужен код пункта-критерия',
            'goals[0].causes[2].criterion: «pres.needs» — не критерий ни одного уровня этой цели',
            'goals[0].causes[4].criterion: причины критерия «pres.client_ready» уже заданы — одна запись на критерий',
        ]);
    });

    it('causes.checkpoints: 1–12 существующих пунктов без повторов, не сам критерий, относятся хотя бы к одному типу цели', () => {
        const causesOf = (checkpoints: unknown) =>
            goalErrorsOf({
                types: ['presentation'],
                causes: [{ criterion: 'pres.demo_agreed', checkpoints }],
            });
        const sizeMessage =
            'goals[0].causes[0].checkpoints: нужен список пунктов-причин — от 1 до 12';
        expect(causesOf([])).toEqual([sizeMessage]);
        expect(
            causesOf(Array.from({ length: 13 }, (_, index) => `p${index}`)),
        ).toEqual([sizeMessage]);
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
});
