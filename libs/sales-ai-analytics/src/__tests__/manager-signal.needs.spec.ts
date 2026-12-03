import { CALL_REPORT_OUTCOME_CONNECTION_LOST } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import { needsMissingState } from '../model/call-badges/call-badges.needs';
import { resolveLiteSignal } from '../model/manager-signal.lite';
import {
    resolveManagerSignal,
    type ManagerSignalCallView,
} from '../model/manager-signal.rules';

/**
 * Сигнал «Презентация без выявленных потребностей» — по общему правилу
 * needsMissingState (бейдж списка и строка «Потребности» на странице звонка):
 * сигнал только когда состояние — «не выявлены». Раздел «Потребности»
 * неактуален или исход «связь прервалась» — судить не по чему, сигнала нет.
 */

const FLAGS = ['conflict', 'compliance', 'door_closed'] as const;

const section = (
    code: string,
    relevance = 100,
    asWas: string | null = null,
) => ({
    section: code,
    relevance,
    score: null,
    asWas,
});

/** Показ был, потребности — по модели «не выявлены». */
const view = (
    overrides: Partial<ManagerSignalCallView> = {},
): ManagerSignalCallView => ({
    riskFlags: [],
    riskEvidence: [],
    objections: [],
    sections: [section('NEEDS', 100, 'Давайте я сразу покажу')],
    presentationDone: true,
    needsFound: false,
    spiralsFull: null,
    outcome: null,
    ...overrides,
});

/** Состояние «потребности не выявлены» той же проекции по общему правилу. */
const needsState = (item: ManagerSignalCallView) =>
    needsMissingState({
        needsFound: item.needsFound,
        needsRelevance:
            item.sections.find(entry => entry.section === 'NEEDS')?.relevance ??
            null,
        outcome: item.outcome,
    });

describe('сигнал «Презентация без выявленных потребностей» — по общему правилу', () => {
    it('состояние «не выявлены» (да) — сигнал', () => {
        const item = view();

        expect(needsState(item)).toBe('yes');
        expect(resolveManagerSignal(item, FLAGS)).toEqual({
            kind: 'presentation_no_needs',
            quote: 'Давайте я сразу покажу',
            quoteSource: 'manager',
            detail: null,
        });
    });

    it('состояние «выявлены» (нет) — сигнала нет', () => {
        const item = view({ needsFound: true });

        expect(needsState(item)).toBe('no');
        expect(resolveManagerSignal(item, FLAGS)).toBeNull();
    });

    it.each([
        [
            'исход «связь прервалась»',
            { outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST },
        ],
        [
            'раздел «Потребности» неактуален',
            { sections: [section('NEEDS', 0)] },
        ],
        ['признака нет', { needsFound: null }],
    ] as const)(
        'состояние «неизвестно» (%s) — сигнала нет',
        (_title, overrides) => {
            const item = view(overrides);

            expect(needsState(item)).toBe('unknown');
            expect(resolveManagerSignal(item, FLAGS)).toBeNull();
        },
    );

    it('сбой «связь прервалась» только в списке сбоев (не исход) — судить есть по чему, сигнал есть', () => {
        expect(
            resolveManagerSignal(view({ connectionLost: true }), FLAGS)?.kind,
        ).toBe('presentation_no_needs');
    });

    it('судить о потребностях не по чему — показ проверяется на С-С-В, как при неизвестных потребностях', () => {
        expect(
            resolveManagerSignal(
                view({
                    outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
                    spiralsFull: 0,
                }),
                FLAGS,
            )?.kind,
        ).toBe('presentation_no_ssv');
    });

    it('витрина (lite-строка): исход «связь прервалась» из отчёта — сигнала нет, без исхода — есть', () => {
        const row = (outcome: string | null) => ({
            riskFlags: [],
            riskEvidence: [],
            objections: [],
            sections: [section('NEEDS')],
            style: { presentationDone: true, needsFound: false },
            report: { outcome, issues: [] },
        });

        expect(
            resolveLiteSignal(
                row(CALL_REPORT_OUTCOME_CONNECTION_LOST) as never,
            ),
        ).toBeNull();
        expect(resolveLiteSignal(row(null) as never)?.kind).toBe(
            'presentation_no_needs',
        );
    });
});
