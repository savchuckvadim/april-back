import {
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { callBadgesOf, callBadgeState } from '../call-badges.evaluate';
import {
    liteRow,
    reportFacts,
    sectionOf,
    styleMarks,
} from './call-badges.fixtures';

/**
 * Обрыв связи — не вина менеджера (26.11.2026): при отмеченном обрыве
 * (исход ИЛИ сбой «связь прервалась») «Следующий контакт не назначен» и
 * «Следующий контакт без даты» —
 * «неизвестно» (судить не по чему), а «Сбой не по вине разговора» — «да»
 * и без сбоев в списке, если исход «связь прервалась». Бейджи потребностей
 * («Потребности не выявлены», «Слабо: потребности») — «неизвестно» только
 * при ИСХОДЕ «связь прервалась» (02.12.2026): сбоем модель иногда помечает
 * разделитель склеенного разговора.
 */
const LOST = CALL_REPORT_OUTCOME_CONNECTION_LOST;
const LOST_ISSUE = { code: CALL_REPORT_ISSUE_CONNECTION_LOST, quote: null };

const lostByOutcome = reportFacts({ outcome: LOST });
const lostByIssue = reportFacts({ outcome: 'postponed', issues: [LOST_ISSUE] });
const noLoss = reportFacts({ outcome: 'postponed' });
/** Клиент закончил разговор по своим обстоятельствам (focus-v3.9): исход обычный. */
const endedByClient = reportFacts({ outcome: 'postponed', endedBy: 'client' });

describe('бейджи шага, когда клиент закончил разговор по своим обстоятельствам', () => {
    const NO_STEP = { set: false, date: null };
    const NO_DATE = { set: true, date: null };

    it('step_missing и step_no_date — неизвестно, как при обрыве (isCallCutShort)', () => {
        expect(
            callBadgeState(
                'step_missing',
                liteRow({ nextStep: NO_STEP, report: endedByClient }),
            ),
        ).toBe('unknown');
        expect(
            callBadgeState(
                'step_no_date',
                liteRow({ nextStep: NO_DATE, report: endedByClient }),
            ),
        ).toBe('unknown');
        expect(
            callBadgesOf(liteRow({ nextStep: NO_STEP, report: endedByClient })),
        ).not.toContain('step_missing');
    });

    it('исход остаётся «отложено», бейдж исхода — обычный; «сбой не по вине разговора» — нет', () => {
        const row = liteRow({ nextStep: NO_STEP, report: endedByClient });
        expect(callBadgeState('outcome_postponed', row)).toBe('yes');
        expect(callBadgeState('outcome_connection_lost', row)).toBe('no');
        expect(callBadgeState('issue', row)).toBe('no');
    });

    it('без признака (null) и с чужим значением — как раньше: «да»', () => {
        for (const endedBy of [null, 'manager']) {
            expect(
                callBadgeState(
                    'step_missing',
                    liteRow({
                        nextStep: NO_STEP,
                        report: reportFacts({ outcome: 'postponed', endedBy }),
                    }),
                ),
            ).toBe('yes');
        }
    });
});

describe('бейджи шага при обрыве связи', () => {
    const NO_STEP = { set: false, date: null };
    const NO_DATE = { set: true, date: null };

    it('step_missing: «следующий контакт не назначен» при обрыве — неизвестно (исход и сбой)', () => {
        for (const report of [lostByOutcome, lostByIssue]) {
            expect(
                callBadgeState(
                    'step_missing',
                    liteRow({ nextStep: NO_STEP, report }),
                ),
            ).toBe('unknown');
        }
    });

    it('step_no_date: «следующий контакт без даты» при обрыве — неизвестно (исход и сбой)', () => {
        for (const report of [lostByOutcome, lostByIssue]) {
            expect(
                callBadgeState(
                    'step_no_date',
                    liteRow({ nextStep: NO_DATE, report }),
                ),
            ).toBe('unknown');
        }
    });

    it('без обрыва бейджи шага как раньше: да / нет', () => {
        expect(
            callBadgeState(
                'step_missing',
                liteRow({ nextStep: NO_STEP, report: noLoss }),
            ),
        ).toBe('yes');
        expect(
            callBadgeState(
                'step_no_date',
                liteRow({ nextStep: NO_DATE, report: noLoss }),
            ),
        ).toBe('yes');
        // Без отчётных фактов вовсе (старый разбор) — тоже как раньше.
        expect(
            callBadgeState('step_missing', liteRow({ nextStep: NO_STEP })),
        ).toBe('yes');
    });

    it('в списке бейджей звонка при обрыве нет «следующий контакт не назначен» и «…без даты»', () => {
        const ids = callBadgesOf(
            liteRow({ nextStep: NO_STEP, report: lostByOutcome }),
        );

        expect(ids).not.toContain('step_missing');
        expect(ids).not.toContain('step_no_date');
        expect(ids).toContain('outcome_connection_lost');
    });
});

describe('бейджи потребностей при обрыве связи', () => {
    const NEEDS_NOT_FOUND = styleMarks({ needsFound: false });
    const WEAK_NEEDS = [sectionOf('NEEDS', 2)];

    it('needs_missing: исход «связь прервалась» — неизвестно, а не «потребности не выявлены»', () => {
        const row = liteRow({ style: NEEDS_NOT_FOUND, report: lostByOutcome });

        expect(callBadgeState('needs_missing', row)).toBe('unknown');
        expect(callBadgesOf(row)).not.toContain('needs_missing');
    });

    it('weak_needs: исход «связь прервалась» — неизвестно, а не «слабо: потребности»', () => {
        const row = liteRow({ sections: WEAK_NEEDS, report: lostByOutcome });

        expect(callBadgeState('weak_needs', row)).toBe('unknown');
        expect(callBadgesOf(row)).not.toContain('weak_needs');
    });

    it('сбой «связь прервалась» в списке (разделитель склеенного разговора) бейджи потребностей не выключает', () => {
        expect(
            callBadgeState(
                'needs_missing',
                liteRow({ style: NEEDS_NOT_FOUND, report: lostByIssue }),
            ),
        ).toBe('yes');
        expect(
            callBadgeState(
                'weak_needs',
                liteRow({ sections: WEAK_NEEDS, report: lostByIssue }),
            ),
        ).toBe('yes');
    });

    it('без обрыва и без фактов отчёта — как раньше', () => {
        for (const report of [noLoss, undefined]) {
            expect(
                callBadgeState(
                    'needs_missing',
                    liteRow({ style: NEEDS_NOT_FOUND, report }),
                ),
            ).toBe('yes');
            expect(
                callBadgeState(
                    'weak_needs',
                    liteRow({ sections: WEAK_NEEDS, report }),
                ),
            ).toBe('yes');
        }
        expect(
            callBadgeState(
                'needs_missing',
                liteRow({
                    style: styleMarks({ needsFound: true }),
                    report: noLoss,
                }),
            ),
        ).toBe('no');
    });

    it('остальные «слабо: раздел» при исходе «связь прервалась» не меняются', () => {
        const row = liteRow({
            sections: [sectionOf('PRESENTATION', 2)],
            report: lostByOutcome,
        });

        expect(callBadgeState('weak_presentation', row)).toBe('yes');
    });
});

describe('бейдж «Сбой не по вине разговора» при обрыве связи', () => {
    it('исход «связь прервалась» при пустом списке сбоев — «да»', () => {
        expect(
            callBadgeState('issue', liteRow({ report: lostByOutcome })),
        ).toBe('yes');
        expect(callBadgesOf(liteRow({ report: lostByOutcome }))).toContain(
            'issue',
        );
    });

    it('сбой «связь прервалась» в списке — «да»', () => {
        expect(callBadgeState('issue', liteRow({ report: lostByIssue }))).toBe(
            'yes',
        );
    });

    it('без обрыва и без сбоев — «нет»; без фактов — «неизвестно»', () => {
        expect(callBadgeState('issue', liteRow({ report: noLoss }))).toBe('no');
        expect(
            callBadgeState('issue', liteRow({ report: reportFacts() })),
        ).toBe('unknown');
    });
});
