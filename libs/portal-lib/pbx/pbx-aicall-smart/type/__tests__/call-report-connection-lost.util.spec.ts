import type { CallReportConnectionLostSource } from '../call-report-connection-lost.util';
import {
    isCallCutShort,
    isCallCutShortBeforeResult,
    isConnectionLostReported,
    isEndedByClient,
} from '../call-report-connection-lost.util';
import {
    CALL_REPORT_ENDED_BY_CLIENT,
    CALL_REPORT_ISSUE_CONNECTION_LOST,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
    CALL_REPORT_RESULT_OUTCOME_CODES,
} from '../pbx-aicall-report-facts.type';

describe('isConnectionLostReported — в разборе отмечен обрыв связи', () => {
    it('исход «связь прервалась» — да', () => {
        expect(
            isConnectionLostReported({
                outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
                issues: [],
            }),
        ).toBe(true);
    });

    it('сбой «связь прервалась» при другом исходе — да', () => {
        expect(
            isConnectionLostReported({
                outcome: 'no_contact',
                issues: [
                    { code: 'wrong_contact' },
                    { code: CALL_REPORT_ISSUE_CONNECTION_LOST },
                ],
            }),
        ).toBe(true);
    });

    it('и исход, и сбой — да', () => {
        expect(
            isConnectionLostReported({
                outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
                issues: [{ code: CALL_REPORT_ISSUE_CONNECTION_LOST }],
            }),
        ).toBe(true);
    });

    it('ни исхода, ни сбоя — нет; «телефония» — не обрыв', () => {
        expect(
            isConnectionLostReported({
                outcome: 'advanced',
                issues: [{ code: 'telephony' }],
            }),
        ).toBe(false);
    });

    it('пустые значения — нет: нет разбора, нет фактов, пустые поля', () => {
        expect(isConnectionLostReported(null)).toBe(false);
        expect(isConnectionLostReported(undefined)).toBe(false);
        expect(isConnectionLostReported({})).toBe(false);
        expect(isConnectionLostReported({ outcome: null, issues: null })).toBe(
            false,
        );
        expect(
            isConnectionLostReported({ outcome: undefined, issues: undefined }),
        ).toBe(false);
        expect(isConnectionLostReported({ outcome: '', issues: [] })).toBe(
            false,
        );
    });

    it('принимает и изменяемый, и readonly-массив сбоев без приведений', () => {
        const mutable: CallReportConnectionLostSource = {
            issues: [{ code: CALL_REPORT_ISSUE_CONNECTION_LOST }],
        };
        const frozen: CallReportConnectionLostSource = {
            issues: [{ code: 'telephony' }] as const,
        };
        expect(isConnectionLostReported(mutable)).toBe(true);
        expect(isConnectionLostReported(frozen)).toBe(false);
    });
});

/**
 * Клиент сам закончил разговор по своим обстоятельствам (focus-v3.9,
 * 09.12.2026): признак `endedBy` разбора. Общий предикат «разговор прерван»
 * объединяет его с обрывом связи; «прерван до результата» — уже: при
 * договорённости или отказе закрытие состоялось.
 */
describe('isEndedByClient — разговор закончил клиент по своим обстоятельствам', () => {
    it('признак client — да; null, нет поля, чужое значение — нет', () => {
        expect(isEndedByClient({ endedBy: CALL_REPORT_ENDED_BY_CLIENT })).toBe(
            true,
        );
        expect(isEndedByClient({ endedBy: null })).toBe(false);
        expect(isEndedByClient({})).toBe(false);
        expect(isEndedByClient({ endedBy: 'manager' })).toBe(false);
        expect(isEndedByClient(null)).toBe(false);
        expect(isEndedByClient(undefined)).toBe(false);
    });
});

describe('isCallCutShort — разговор прерван: обрыв связи или клиент закончил', () => {
    it('обрыв связи по исходу или сбою — да, как у isConnectionLostReported', () => {
        expect(
            isCallCutShort({ outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST }),
        ).toBe(true);
        expect(
            isCallCutShort({
                outcome: 'refused',
                issues: [{ code: CALL_REPORT_ISSUE_CONNECTION_LOST }],
            }),
        ).toBe(true);
    });

    it('клиент закончил разговор при любом исходе — да; исход не меняется', () => {
        for (const outcome of ['postponed', 'callback_dated', 'advanced']) {
            const facts = { outcome, issues: [], endedBy: 'client' };
            expect(isCallCutShort(facts)).toBe(true);
            expect(isConnectionLostReported(facts)).toBe(false);
            expect(facts.outcome).toBe(outcome);
        }
    });

    it('обычное завершение — нет: без признака, с null, с чужим значением, пустые факты', () => {
        expect(isCallCutShort({ outcome: 'postponed', issues: [] })).toBe(
            false,
        );
        expect(
            isCallCutShort({ outcome: 'postponed', issues: [], endedBy: null }),
        ).toBe(false);
        expect(isCallCutShort({ outcome: 'refused', endedBy: 'manager' })).toBe(
            false,
        );
        expect(isCallCutShort(null)).toBe(false);
        expect(isCallCutShort(undefined)).toBe(false);
        expect(isCallCutShort({})).toBe(false);
    });
});

describe('isCallCutShortBeforeResult — прерван до результата', () => {
    it('исход «связь прервалась» — да; обрыв только сбоем при результате — нет', () => {
        expect(
            isCallCutShortBeforeResult({
                outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST,
            }),
        ).toBe(true);
        expect(
            isCallCutShortBeforeResult({ outcome: 'advanced', endedBy: null }),
        ).toBe(false);
    });

    it('клиент закончил без договорённости и без отказа — да (отложено, без контакта, исход не размечен)', () => {
        for (const outcome of ['postponed', 'no_contact', null, undefined]) {
            expect(
                isCallCutShortBeforeResult({ outcome, endedBy: 'client' }),
            ).toBe(true);
        }
    });

    it('клиент закончил, но менеджер успел договориться или получить отказ — нет: закрытие состоялось', () => {
        expect(CALL_REPORT_RESULT_OUTCOME_CODES).toEqual([
            'advanced',
            'callback_dated',
            'refused',
        ]);
        for (const outcome of CALL_REPORT_RESULT_OUTCOME_CODES) {
            const facts = { outcome, endedBy: 'client' };
            expect(isCallCutShortBeforeResult(facts)).toBe(false);
            // Но разговор всё равно прерван — для флага «дверь» и шага.
            expect(isCallCutShort(facts)).toBe(true);
        }
    });

    it('обычное завершение — нет', () => {
        expect(
            isCallCutShortBeforeResult({ outcome: 'postponed', endedBy: null }),
        ).toBe(false);
        expect(isCallCutShortBeforeResult({ outcome: 'postponed' })).toBe(
            false,
        );
        expect(isCallCutShortBeforeResult(null)).toBe(false);
    });
});
