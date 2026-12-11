import {
    PORTAL_ANALYSIS_RULE,
    PORTAL_ANALYSIS_RULE_CODES,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    callListIndexWithRules,
    callListPointDefsWithRules,
    callListQueryWithRules,
} from '../calls-list-rules.util';
import { indexOf, pointDefOf, queryOf, rowOf } from './calls-list.fixtures';

/**
 * Правила разбора портала в разделе «Разборы звонков»: приведение типов
 * звонка на копии. Без правила «один холодный звонок» функции возвращают
 * тот же объект; с правилом сохранённый тип call становится cold.
 */
describe('calls-list-rules.util — типы звонков по правилам портала', () => {
    const ON: PortalAnalysisRuleCode[] = [PORTAL_ANALYSIS_RULE.coldSingle];
    const WITHOUT_RULE: ReadonlyArray<
        readonly [string, readonly PortalAnalysisRuleCode[]]
    > = [
        ['набор пуст', []],
        [
            'включены только другие правила',
            PORTAL_ANALYSIS_RULE_CODES.filter(
                code => code !== PORTAL_ANALYSIS_RULE.coldSingle,
            ),
        ],
    ];

    const index = () =>
        indexOf(
            [
                rowOf('1', { callType: 'cold' }),
                rowOf('2', { callType: 'call' }),
                rowOf('3', { callType: 'presentation' }),
                rowOf('4', { callType: null }),
                // Ранняя запись разговора: тип — из классификатора.
                rowOf('5', {
                    callType: 'call',
                    mainTranscriptionId: '2',
                    recordOrder: 1,
                }),
            ],
            {},
            { '447': 'Иванова Мария' },
            ['p.a'],
        );

    describe.each(WITHOUT_RULE)('без правила (%s)', (_name, rules) => {
        it('выборка, запрос и пункты — те же объекты', () => {
            const stored = index();
            const query = queryOf({ callTypes: ['call', 'cold'] });
            const defs = [pointDefOf('p.a', { callTypes: ['cold', 'call'] })];
            expect(callListIndexWithRules(stored, rules)).toBe(stored);
            expect(callListQueryWithRules(query, rules)).toBe(query);
            expect(callListPointDefsWithRules(defs, rules)).toBe(defs);
        });
    });

    describe('с правилом «один холодный звонок»', () => {
        it('сохранённый тип call в выборке становится cold, остальное — как было', () => {
            const stored = index();
            const merged = callListIndexWithRules(stored, ON);
            expect(merged.rows.map(row => row.callType)).toEqual([
                'cold',
                'cold',
                'presentation',
                null,
                'cold',
            ]);
            // Строки с другим типом — те же объекты, слитые — копии.
            expect(merged.rows[0]).toBe(stored.rows[0]);
            expect(merged.rows[2]).toBe(stored.rows[2]);
            expect(merged.rows[1]).toEqual({
                ...stored.rows[1],
                callType: 'cold',
            });
            expect(merged.rows[4]).toMatchObject({
                mainTranscriptionId: '2',
                recordOrder: 1,
            });
            expect(merged.pointCodes).toBe(stored.pointCodes);
            expect(merged.reviews).toBe(stored.reviews);
            expect(merged.managerNames).toBe(stored.managerNames);
        });

        it('общая выборка из кэша не меняется', () => {
            const stored = index();
            const before = JSON.stringify(stored);
            callListIndexWithRules(stored, ON);
            expect(JSON.stringify(stored)).toBe(before);
            expect(stored.rows[1].callType).toBe('call');
        });

        it('фильтр по call отбирает то же, что по cold; повторов нет', () => {
            const query = queryOf({
                callTypes: ['call', 'presentation', 'cold'],
                page: 2,
            });
            const merged = callListQueryWithRules(query, ON);
            expect(merged.callTypes).toEqual(['cold', 'presentation']);
            expect(merged).toEqual({ ...query, callTypes: merged.callTypes });
            expect(query.callTypes).toEqual(['call', 'presentation', 'cold']);
            expect(
                callListQueryWithRules(queryOf({ callTypes: ['call'] }), ON)
                    .callTypes,
            ).toEqual(['cold']);
        });

        it('типы пунктов методики: общий пункт cold и call — один тип cold', () => {
            const defs = [
                pointDefOf('p.a', { callTypes: ['cold', 'call'] }),
                pointDefOf('p.b', { callTypes: ['call'] }),
                pointDefOf('p.c', { callTypes: ['presentation'], main: true }),
            ];
            const merged = callListPointDefsWithRules(defs, ON);
            expect(merged.map(def => def.callTypes)).toEqual([
                ['cold'],
                ['cold'],
                ['presentation'],
            ]);
            expect(merged[2]).toEqual(defs[2]);
            expect(merged.map(def => def.code)).toEqual(['p.a', 'p.b', 'p.c']);
            // Описания пунктов методики портала не меняются.
            expect(defs[0].callTypes).toEqual(['cold', 'call']);
        });
    });
});
