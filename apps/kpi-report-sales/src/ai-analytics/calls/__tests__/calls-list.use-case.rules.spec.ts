import {
    PORTAL_ANALYSIS_RULE,
    PORTAL_ANALYSIS_RULE_CODES,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { CallListIndex, CallListPointsView } from '../calls-list.types';
import type { CallsListRequestDto } from '../dto/calls-list-request.dto';
import { indexOf, pointDefOf, pointsOf, rowOf } from './calls-list.fixtures';
import { DOMAIN, dtoOf, harness, LEADER } from './calls-list.use-case.harness';

const POINT_CODES = ['p.a', 'p.b'];
const COLD_SINGLE: PortalAnalysisRuleCode[] = [PORTAL_ANALYSIS_RULE.coldSingle];
const COLD_SINGLE_TITLE = 'Холодный звонок';

/**
 * Методика портала, как у воронежской: основной пункт p.a общий для
 * холодного звонка и «Звонка», пункт p.b — только для «Звонка».
 */
const PORTAL_POINTS: CallListPointsView = {
    methodology: { code: 'goal', title: 'Методика «от цели»' },
    defs: [
        pointDefOf('p.a', { callTypes: ['cold', 'call'], main: true }),
        pointDefOf('p.b', { callTypes: ['call'] }),
    ],
};

/**
 * Выборка периода с сохранёнными кодами: один холодный звонок, два «Звонка»
 * (старые разборы, не переразбираются), презентация и «Звонок» менеджера 512
 * вне периметра руководителя.
 */
const storedIndex = (): CallListIndex =>
    indexOf(
        [
            rowOf('1', {
                callType: 'cold',
                startedAt: '2026-11-03T08:00:00Z',
                points: pointsOf(POINT_CODES, { 'p.a': 'missed' }),
            }),
            rowOf('2', {
                callType: 'call',
                startedAt: '2026-11-04T08:00:00Z',
                points: pointsOf(POINT_CODES, {
                    'p.a': 'done',
                    'p.b': 'done',
                }),
            }),
            rowOf('3', {
                callType: 'call',
                startedAt: '2026-11-05T08:00:00Z',
                points: pointsOf(POINT_CODES, { 'p.a': 'missed' }),
            }),
            rowOf('4', {
                callType: 'presentation',
                startedAt: '2026-11-06T08:00:00Z',
            }),
            rowOf('5', {
                callType: 'call',
                managerId: '512',
                startedAt: '2026-11-07T08:00:00Z',
            }),
        ],
        {},
        { '447': 'Иванова Мария' },
        POINT_CODES,
    );

const run = (
    analysisRules: readonly PortalAnalysisRuleCode[] | undefined,
    fields: Partial<CallsListRequestDto> = {},
) => {
    const built = harness(PORTAL_POINTS, {
        index: storedIndex(),
        analysisRules,
    });
    return { ...built, result: built.useCase.execute(dtoOf(fields), LEADER) };
};

const idsOf = (items: { transcriptionId: string }[]): string[] =>
    items.map(item => item.transcriptionId);

describe('CallsListUseCase: правила разбора портала', () => {
    describe('без правила «один холодный звонок» ответ прежний', () => {
        const WITHOUT_RULE: ReadonlyArray<
            readonly [string, readonly PortalAnalysisRuleCode[] | undefined]
        > = [
            ['загрузчик правил не подключён', undefined],
            ['у портала правил нет', []],
            [
                'включены только другие правила',
                PORTAL_ANALYSIS_RULE_CODES.filter(
                    code => code !== PORTAL_ANALYSIS_RULE.coldSingle,
                ),
            ],
        ];
        const REQUESTS: ReadonlyArray<
            readonly [string, Partial<CallsListRequestDto>]
        > = [
            ['без фильтров', {}],
            ['фильтр по типу cold', { callTypes: ['cold'] }],
            ['фильтр по типу call', { callTypes: ['call'] }],
            ['пункт методики', { points: [{ code: 'p.b', state: 'done' }] }],
        ];

        it('типы и подписи — сохранённые: cold и call раздельно', async () => {
            const result = await run(undefined).result;
            expect(result.total).toBe(4);
            expect(result.facets.callTypes).toEqual([
                {
                    code: 'call',
                    title: 'Звонок (цель — презентация)',
                    count: 2,
                },
                { code: 'cold', title: 'Холодный (выход на ЛПР)', count: 1 },
                { code: 'presentation', title: 'Презентация', count: 1 },
            ]);
            expect(
                result.items.map(item => [item.callType, item.callTypeTitle]),
            ).toEqual([
                ['presentation', 'Презентация'],
                ['call', 'Звонок (цель — презентация)'],
                ['call', 'Звонок (цель — презентация)'],
                ['cold', 'Холодный (выход на ЛПР)'],
            ]);
        });

        describe.each(WITHOUT_RULE)('%s', (_name, rules) => {
            it.each(REQUESTS)(
                '%s — ответ тот же, что без загрузчика правил',
                async (_request, fields) => {
                    const expected = await run(undefined, fields).result;
                    const actual = await run(rules, fields).result;
                    expect(actual).toEqual(expected);
                    expect(JSON.stringify(actual)).toBe(
                        JSON.stringify(expected),
                    );
                },
            );
        });

        it('фильтр по cold не находит call, типы пункта не слиты', async () => {
            const cold = await run([], { callTypes: ['cold'] }).result;
            expect(idsOf(cold.items)).toEqual(['1']);
            const locked = await run([], {
                points: [{ code: 'p.a', state: 'missed' }],
            }).result;
            expect(locked.callTypesLock).toEqual(['cold', 'call']);
        });
    });

    describe('с правилом «один холодный звонок»', () => {
        it('правила читаются по домену портала', async () => {
            const { rules, result } = run(COLD_SINGLE);
            await result;
            expect(rules?.forDomain).toHaveBeenCalledWith(DOMAIN);
        });

        it('строка с сохранённым call — код cold и подпись «Холодный звонок»', async () => {
            const result = await run(COLD_SINGLE).result;
            expect(result.total).toBe(4);
            expect(
                result.items.map(item => [
                    item.transcriptionId,
                    item.callType,
                    item.callTypeTitle,
                ]),
            ).toEqual([
                ['4', 'presentation', 'Презентация'],
                ['3', 'cold', COLD_SINGLE_TITLE],
                ['2', 'cold', COLD_SINGLE_TITLE],
                ['1', 'cold', COLD_SINGLE_TITLE],
            ]);
        });

        it('фасет типов складывает счётчики cold и call и не содержит call', async () => {
            const before = await run(undefined).result;
            const result = await run(COLD_SINGLE).result;
            expect(result.facets.callTypes).toEqual([
                { code: 'cold', title: COLD_SINGLE_TITLE, count: 3 },
                { code: 'presentation', title: 'Презентация', count: 1 },
            ]);
            const countOf = (code: string): number =>
                before.facets.callTypes.find(facet => facet.code === code)
                    ?.count ?? 0;
            expect(result.facets.callTypes[0].count).toBe(
                countOf('cold') + countOf('call'),
            );
            // Звонок менеджера вне периметра в счётчик не попал.
            expect(result.facets.managers).toEqual(before.facets.managers);
        });

        it('фильтр по cold находит и бывшие call', async () => {
            const result = await run(COLD_SINGLE, { callTypes: ['cold'] })
                .result;
            expect(idsOf(result.items)).toEqual(['3', '2', '1']);
            expect(result.total).toBe(3);
        });

        it('фильтр по call (старая ссылка) отбирает то же, что по cold', async () => {
            const byCall = await run(COLD_SINGLE, { callTypes: ['call'] })
                .result;
            const byCold = await run(COLD_SINGLE, { callTypes: ['cold'] })
                .result;
            expect(byCall).toEqual(byCold);
        });

        it('пункты методики: типы пункта слиты, замок типов — cold', async () => {
            const shared = await run(COLD_SINGLE, {
                points: [{ code: 'p.a', state: 'missed' }],
            }).result;
            expect(shared.callTypesLock).toEqual(['cold']);
            // Пункт общий для cold и call: находит и холодный, и бывший call.
            expect(idsOf(shared.items)).toEqual(['3', '1']);
            expect(shared.facets.points.map(point => point.callTypes)).toEqual([
                ['cold'],
                ['cold'],
            ]);

            const callOnly = await run(COLD_SINGLE, {
                points: [{ code: 'p.b', state: 'done' }],
            }).result;
            expect(callOnly.callTypesLock).toEqual(['cold']);
            expect(idsOf(callOnly.items)).toEqual(['2']);
        });

        it('пункт методики вместе с фильтром по cold — бывший call остаётся', async () => {
            const result = await run(COLD_SINGLE, {
                callTypes: ['cold'],
                points: [{ code: 'p.a', state: 'missed' }],
            }).result;
            expect(idsOf(result.items)).toEqual(['3', '1']);
            expect(
                result.facets.points.find(point => point.code === 'p.a'),
            ).toMatchObject({ done: 1, missed: 2 });
        });

        it('выборка периода из кэша не меняется: в ней сохранённые коды', async () => {
            const { index, result } = run(COLD_SINGLE);
            const before = JSON.stringify(index);
            await result;
            expect(JSON.stringify(index)).toBe(before);
            expect(index.rows.map(row => row.callType)).toEqual([
                'cold',
                'call',
                'call',
                'presentation',
                'call',
            ]);
        });
    });
});
