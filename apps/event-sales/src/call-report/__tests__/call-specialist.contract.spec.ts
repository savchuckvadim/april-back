import { CALL_REPORT_SPECIALIST_CODES } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    CALL_DEEP_ANALYSIS_SCHEMA,
    CALL_DEEP_ANALYSIS_SYSTEM_PROMPT,
} from '../contracts/call-deep-analysis.contract';
import {
    FOCUS_FORM_PROMPT,
    FOCUS_FORM_SCHEMA,
} from '../contracts/call-focus-analysis.contract';
import { buildFocusPasses } from '../contracts/call-focus-passes.contract';

/**
 * Специальность «Специалист по закупкам» (focus-v3.7 / v3.8, 07.12.2026):
 * код procurement — в схемах ответа (из константы portal-lib), признаки по
 * лексике — в текстах заданий цельного разбора и прохода «форма».
 */
type Schema = Record<string, unknown>;

const specialistEnumOf = (schema: Schema): unknown =>
    ((schema.properties as Schema).specialist as Schema).enum;

describe('задание модели: специалист по закупкам', () => {
    it('схемы берут коды из константы: procurement есть, null разрешён', () => {
        for (const schema of [CALL_DEEP_ANALYSIS_SCHEMA, FOCUS_FORM_SCHEMA]) {
            expect(specialistEnumOf(schema)).toEqual([
                ...CALL_REPORT_SPECIALIST_CODES,
                null,
            ]);
            expect(specialistEnumOf(schema)).toContain('procurement');
        }
    });

    it('схема прохода «форма» с цитатами — тот же перечень', () => {
        const form = buildFocusPasses({
            quoteEvidence: true,
            callType: 'presentation',
        }).find(pass => pass.key === 'form');
        expect(specialistEnumOf(form?.schema ?? {})).toContain('procurement');
    });

    it.each([
        ['цельный разбор', CALL_DEEP_ANALYSIS_SYSTEM_PROMPT],
        ['проход «форма»', FOCUS_FORM_PROMPT],
    ])('%s: признаки закупок в тексте задания', (_name, prompt) => {
        for (const sign of [
            'закупки',
            'тендеры',
            '44-ФЗ / 223-ФЗ',
            'ОКПД',
            'котировки',
            'специалист по закупкам (procurement',
        ]) {
            expect(prompt).toContain(sign);
        }
    });
});
