import {
    CALL_REPORT_ENDED_BY_CLIENT,
    CALL_REPORT_OUTCOME_CONNECTION_LOST,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-report-facts.type';
import {
    CALL_REPORT_CHECKLIST_LOST_CALL_TYPES,
    isChecklistLostInTask,
    isChecklistLostRuleApplied,
} from '../checklist-connection-lost.rule';

/**
 * Правило портала «чек-листы при обрыве связи» применяется к разбору, когда
 * блок был в задании, тип — с чек-листами и разговор прерван до результата:
 * исход «связь прервалась» либо (версия 2, 09.12.2026) клиент закончил
 * разговор по своим обстоятельствам без договорённости и без отказа.
 */
const TAG = 'cold-demo@1,connection-lost@2';
const [CHECKLIST_TYPE] = CALL_REPORT_CHECKLIST_LOST_CALL_TYPES;

describe('isChecklistLostInTask', () => {
    it('по имени правила в метке, версия не важна; без метки — нет', () => {
        expect(isChecklistLostInTask('connection-lost@1')).toBe(true);
        expect(isChecklistLostInTask(TAG)).toBe(true);
        expect(isChecklistLostInTask('cold-demo@1')).toBe(false);
        expect(isChecklistLostInTask(null)).toBe(false);
    });
});

describe('isChecklistLostRuleApplied', () => {
    const analysis = (patch: {
        callType?: string;
        outcome?: string | null;
        endedBy?: string | null;
    }) => ({ callType: CHECKLIST_TYPE, ...patch });

    it('исход «связь прервалась» у типа с чек-листами — да', () => {
        expect(
            isChecklistLostRuleApplied(
                TAG,
                analysis({ outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST }),
            ),
        ).toBe(true);
    });

    it('клиент закончил разговор без договорённости и без отказа — да; исход при этом обычный', () => {
        for (const outcome of ['postponed', 'no_contact', null]) {
            expect(
                isChecklistLostRuleApplied(
                    TAG,
                    analysis({ outcome, endedBy: CALL_REPORT_ENDED_BY_CLIENT }),
                ),
            ).toBe(true);
        }
    });

    it('клиент закончил, но менеджер договорился или получил отказ — нет', () => {
        for (const outcome of ['callback_dated', 'advanced', 'refused']) {
            expect(
                isChecklistLostRuleApplied(
                    TAG,
                    analysis({ outcome, endedBy: CALL_REPORT_ENDED_BY_CLIENT }),
                ),
            ).toBe(false);
        }
    });

    it('обычное завершение, тип без чек-листов или метка без правила — нет', () => {
        expect(
            isChecklistLostRuleApplied(
                TAG,
                analysis({ outcome: 'postponed', endedBy: null }),
            ),
        ).toBe(false);
        expect(
            isChecklistLostRuleApplied(
                TAG,
                analysis({
                    callType: 'cold',
                    outcome: 'postponed',
                    endedBy: CALL_REPORT_ENDED_BY_CLIENT,
                }),
            ),
        ).toBe(false);
        expect(
            isChecklistLostRuleApplied(
                'cold-demo@1',
                analysis({ outcome: CALL_REPORT_OUTCOME_CONNECTION_LOST }),
            ),
        ).toBe(false);
    });
});
