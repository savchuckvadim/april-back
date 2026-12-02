import { parseMethodology } from '../methodology.validator';

const point = (
    code: string,
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code,
    title: `Пункт ${code}`,
    types: ['presentation'],
    evidence: 'quote',
    mandatory: true,
    ...over,
});

const config = (
    checkpoints: Record<string, unknown>[],
    over: Record<string, unknown> = {},
): Record<string, unknown> => ({
    code: 'new-client',
    title: 'Новый клиент',
    version: '1.0.0',
    types: ['presentation'],
    checkpoints,
    ...over,
});

const errorsOf = (input: unknown): string[] => {
    const result = parseMethodology(input);
    return result.ok ? [] : result.errors;
};

/**
 * Пункты-ошибки в валидаторе (правка ревью 02.12.2026): ошибка
 * подтверждается только цитатой; условие «пункт пропущен» по ошибке
 * значит «ошибки не было» — такое условие отклоняется.
 */
describe('parseMethodology: пункты-ошибки (K6, K7)', () => {
    it('ошибка с evidence: fact отклоняется; с quote и правило с fact — проходят', () => {
        expect(
            errorsOf(
                config([
                    point('pres.demo', { kind: 'error', evidence: 'fact' }),
                ]),
            ),
        ).toEqual([
            'checkpoints[0].evidence: пункт-ошибка подтверждается только дословной цитатой — укажите quote',
        ]);
        expect(
            errorsOf(config([point('pres.demo', { kind: 'error' })])),
        ).toEqual([]);
        expect(
            errorsOf(
                config([
                    point('pres.no_step', {
                        kind: 'error',
                        evidence: 'fact',
                        rule: [
                            { op: 'is', field: 'nextStepSet', value: false },
                        ],
                    }),
                ]),
            ),
        ).toEqual([]);
    });

    it('checkpoint_missed по пункту-ошибке в ограничителе и в правиле — ошибка с путём', () => {
        const errors = errorsOf(
            config(
                [
                    point('pres.demo', { kind: 'error' }),
                    point('pres.clean', {
                        evidence: 'fact',
                        rule: [
                            {
                                op: 'checkpoint_missed',
                                checkpoint: 'pres.demo',
                            },
                        ],
                    }),
                ],
                {
                    caps: [
                        {
                            code: 'cap.demo',
                            title: 'реакция на отсутствие ошибки',
                            when: [
                                {
                                    op: 'checkpoint_missed',
                                    checkpoint: 'pres.demo',
                                },
                            ],
                            target: 'total',
                            max: 6,
                        },
                    ],
                },
            ),
        );
        expect(errors).toEqual([
            expect.stringMatching(
                /^checkpoints\[1\]\.rule\[0\]\.op: «pres\.demo» — пункт-ошибка/,
            ),
            expect.stringMatching(
                /^caps\[0\]\.when\[0\]\.op: «pres\.demo» — пункт-ошибка.*checkpoint_done/,
            ),
        ]);
    });

    it('checkpoint_done по ошибке и checkpoint_missed по проверке — проходят', () => {
        expect(
            errorsOf(
                config(
                    [
                        point('pres.demo', { kind: 'error' }),
                        point('pres.needs'),
                    ],
                    {
                        caps: [
                            {
                                code: 'cap.demo',
                                title: 'подменил показ',
                                when: [
                                    {
                                        op: 'checkpoint_done',
                                        checkpoint: 'pres.demo',
                                    },
                                ],
                                target: 'total',
                                max: 4,
                            },
                            {
                                code: 'cap.needs',
                                title: 'без потребностей',
                                when: [
                                    {
                                        op: 'checkpoint_missed',
                                        checkpoint: 'pres.needs',
                                    },
                                ],
                                target: 'total',
                                max: 6,
                            },
                        ],
                    },
                ),
            ),
        ).toEqual([]);
    });
});
