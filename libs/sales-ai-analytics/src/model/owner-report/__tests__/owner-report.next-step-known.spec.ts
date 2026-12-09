import {
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import { buildOwnerReportFacts } from '../owner-report';
import { nextStepDatedOf } from '../owner-report.share';
import type {
    OwnerReportCall,
    OwnerReportCallInput,
} from '../owner-report.types';
import {
    OCTOBER,
    call,
    defaultReport,
    resetCounter,
} from './owner-report.fixture';

const LOST = CALL_REPORT_OUTCOME_CONNECTION_LOST;

/**
 * Доля «шаг с датой» в отчёте собственнику при обрыве связи: оборванный
 * разговор без даты шага — «неизвестно» и в долю не входит; с датой —
 * считается; обычный разговор без шага — как раньше.
 */
const DATED = { set: true, date: '2026-10-20', kind: 'presentation' };
const NO_STEP = { set: false, date: null, kind: null };
const NO_DATE = { set: true, date: null, kind: null };

type DatedSource = Pick<
    OwnerReportCall,
    'outcome' | 'issues' | 'nextStepDated'
> &
    Partial<Pick<OwnerReportCall, 'endedBy'>>;

const LOST_ISSUE = [CALL_REPORT_ISSUE_CONNECTION_LOST];

const DATED_CASES: [string, DatedSource, boolean | null][] = [
    [
        'обычный с датой',
        { outcome: 'advanced', issues: [], nextStepDated: true },
        true,
    ],
    [
        'обычный без даты',
        { outcome: 'advanced', issues: [], nextStepDated: false },
        false,
    ],
    [
        'оборванный без даты — неизвестно',
        { outcome: LOST, issues: [], nextStepDated: false },
        null,
    ],
    [
        'оборванный с датой — считается',
        { outcome: LOST, issues: [], nextStepDated: true },
        true,
    ],
    [
        'обрыв только в списке сбоев, без даты — неизвестно',
        { outcome: 'refused', issues: LOST_ISSUE, nextStepDated: false },
        null,
    ],
    [
        'обрыв только в списке сбоев, с датой — считается',
        { outcome: 'advanced', issues: LOST_ISSUE, nextStepDated: true },
        true,
    ],
    [
        'исход не размечен (старый разбор)',
        { outcome: null, issues: null, nextStepDated: false },
        false,
    ],
    // Клиент закончил разговор по своим обстоятельствам (focus-v3.9):
    // исход обычный, признак endedBy — тот же прерванный разговор.
    [
        'клиент закончил разговор, без даты — неизвестно',
        {
            outcome: 'postponed',
            issues: [],
            nextStepDated: false,
            endedBy: 'client',
        },
        null,
    ],
    [
        'клиент закончил разговор, с датой — считается',
        {
            outcome: 'callback_dated',
            issues: [],
            nextStepDated: true,
            endedBy: 'client',
        },
        true,
    ],
    [
        'обычное «отложено» без даты (признака нет) — не считается, как раньше',
        {
            outcome: 'postponed',
            issues: [],
            nextStepDated: false,
            endedBy: null,
        },
        false,
    ],
];

describe('nextStepDatedOf: шаг с датой для доли', () => {
    it.each(DATED_CASES)('%s', (_label, source, expected) => {
        expect(nextStepDatedOf(source)).toBe(expected);
    });
});

describe('отчёт собственнику: «шаг с датой» при обрыве связи', () => {
    beforeEach(resetCounter);

    const base = (): OwnerReportCallInput[] => [
        call({ nextStep: DATED }),
        call({ nextStep: DATED }),
        call({ nextStep: DATED }),
        call({ nextStep: NO_STEP }),
    ];
    const stageControl = (rows: OwnerReportCallInput[]) =>
        buildOwnerReportFacts(rows, OCTOBER).management.signs.find(
            sign => sign.code === 'stage_control',
        );
    const managerShare = (rows: OwnerReportCallInput[]) => {
        const { successes, n } = buildOwnerReportFacts(rows, OCTOBER)
            .managers[0].nextStepDated;

        return { successes, n };
    };

    it('обычный звонок без шага остаётся в знаменателе: 3 из 4', () => {
        expect(managerShare(base())).toEqual({ successes: 3, n: 4 });
    });

    it('оборванный без шага или без даты доли и знаменателя не меняет', () => {
        const rows = [
            ...base(),
            call({ outcome: LOST, nextStep: NO_STEP }),
            call({ outcome: LOST, nextStep: NO_DATE }),
        ];

        expect(managerShare(rows)).toEqual(managerShare(base()));
        expect(stageControl(rows)?.n).toBe(stageControl(base())?.n);
        expect(stageControl(rows)?.value).toBe(stageControl(base())?.value);
    });

    it('оборванный с шагом и датой считается: 4 из 5', () => {
        const rows = [...base(), call({ outcome: LOST, nextStep: DATED })];

        expect(managerShare(rows)).toEqual({ successes: 4, n: 5 });
    });

    it('клиент закончил разговор (endedBy из report) без шага — доли и знаменателя не меняет; с датой — считается', () => {
        const endedByClient = (nextStep: typeof NO_STEP | typeof DATED) =>
            call({
                nextStep,
                report: defaultReport({
                    outcome: nextStep.set ? 'callback_dated' : 'postponed',
                    endedBy: 'client',
                }),
            });

        expect(managerShare([...base(), endedByClient(NO_STEP)])).toEqual(
            managerShare(base()),
        );
        expect(managerShare([...base(), endedByClient(DATED)])).toEqual({
            successes: 4,
            n: 5,
        });
    });

    it('в презентациях: оборванный без даты шага в долю не входит', () => {
        const presentation = (patch: Parameters<typeof call>[0]) =>
            call({ callType: 'presentation', ...patch });
        const rows = [
            presentation({ nextStep: DATED }),
            presentation({ nextStep: NO_STEP }),
            presentation({ outcome: LOST, nextStep: NO_STEP }),
        ];

        const share = buildOwnerReportFacts(rows, OCTOBER).presentations
            .nextStepDated;

        expect({ successes: share.successes, n: share.n }).toEqual({
            successes: 1,
            n: 2,
        });
    });
});
