import { CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES } from '../call-report-no-question-norm.util';
import {
    CALL_REPORT_CALL_TYPE_CODES,
    CALL_REPORT_TYPE_PROFILES,
} from '../pbx-aicall-smart.type';

/**
 * Правило портала «нормы числа вопросов нет» (no_question_norm, 11.12.2026):
 * перечень типов, задание которых правило меняет, — ровно те, у кого во
 * встроенном профиле норма задана. Тип с нормой вне перечня остался бы с
 * нормой в задании при включённом правиле; тип без нормы в перечне получил
 * бы метку правила при прежнем профиле.
 */

describe('правило «нормы числа вопросов нет»: перечень типов', () => {
    it('в перечне — все встроенные типы с нормой числа вопросов, в порядке справочника, и только они', () => {
        const withNorm = CALL_REPORT_CALL_TYPE_CODES.filter(
            code => CALL_REPORT_TYPE_PROFILES[code].questionsNorm !== null,
        );

        expect([...CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES]).toEqual(withNorm);
    });

    it('типы воронки продажи и приглашение на мероприятие — в перечне; оплата, «другое» и нерелевантный — нет', () => {
        expect([...CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES]).toEqual([
            'cold',
            'site_lead',
            'call',
            'presentation',
            'refine',
            'decision',
            'event_invite',
        ]);
        for (const code of ['payment', 'other', 'irrelevant'] as const) {
            expect(CALL_REPORT_TYPE_PROFILES[code].questionsNorm).toBeNull();
        }
    });
});
