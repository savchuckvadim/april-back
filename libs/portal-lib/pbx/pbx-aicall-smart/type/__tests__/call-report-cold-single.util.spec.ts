import type { PortalAnalysisRuleCode } from '../../../../store/ai-settings/portal-analysis-rules.types';
import {
    CALL_REPORT_COLD_SINGLE_CALL_TYPE,
    CALL_REPORT_COLD_SINGLE_CALL_TYPES,
    CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE,
    CALL_REPORT_COLD_SINGLE_TITLE,
    coldSingleCallTypeOf,
    isColdSingleEnabled,
} from '../call-report-cold-single.util';
import { CALL_REPORT_CALL_TYPE_CODES } from '../pbx-aicall-smart.type';

/**
 * Правило портала «один холодный звонок» (cold_single, 11.12.2026): на
 * портале с правилом тип call — это cold. Замена — одна функция, её зовут
 * все места, где тип звонка фиксируется.
 */

const ON: PortalAnalysisRuleCode[] = ['cold_single'];
const OTHER_RULES: PortalAnalysisRuleCode[] = [
    'cold_demo',
    'connection_lost',
    'agreed_step',
    'no_question_norm',
    'client_story',
];

describe('правило «один холодный звонок»: слияние типа', () => {
    it('константы правила: сливается call, остаётся cold, название — «Холодный звонок»', () => {
        expect(CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE).toBe('call');
        expect(CALL_REPORT_COLD_SINGLE_CALL_TYPE).toBe('cold');
        expect(CALL_REPORT_COLD_SINGLE_TITLE).toBe('Холодный звонок');
        // Задание правило меняет только у холодного: call до задания не доходит.
        expect(CALL_REPORT_COLD_SINGLE_CALL_TYPES).toEqual(['cold']);
    });

    it('правило включено: call → cold, вместе с другими правилами — тоже', () => {
        expect(coldSingleCallTypeOf('call', ON)).toBe('cold');
        expect(coldSingleCallTypeOf('call', [...OTHER_RULES, ...ON])).toBe(
            'cold',
        );
    });

    it('правило включено: остальные типы, чужой код и «тип не задан» — как есть', () => {
        for (const code of CALL_REPORT_CALL_TYPE_CODES) {
            if (code === 'call') continue;
            expect(coldSingleCallTypeOf(code, ON)).toBe(code);
        }
        expect(coldSingleCallTypeOf('renewal-call', ON)).toBe('renewal-call');
        expect(coldSingleCallTypeOf('CALL', ON)).toBe('CALL');
        expect(coldSingleCallTypeOf(null, ON)).toBeNull();
        expect(coldSingleCallTypeOf(undefined, ON)).toBeUndefined();
    });

    it.each<[string, PortalAnalysisRuleCode[] | null | undefined]>([
        ['правил нет', []],
        ['настройки без поля', undefined],
        ['null', null],
        ['включены только другие правила', OTHER_RULES],
    ])('правило выключено (%s): тип call остаётся call', (_case, rules) => {
        expect(isColdSingleEnabled(rules)).toBe(false);
        for (const code of CALL_REPORT_CALL_TYPE_CODES) {
            expect(coldSingleCallTypeOf(code, rules)).toBe(code);
        }
        expect(coldSingleCallTypeOf(null, rules)).toBeNull();
    });

    it('включённость: по коду правила в наборе', () => {
        expect(isColdSingleEnabled(ON)).toBe(true);
        expect(isColdSingleEnabled([...OTHER_RULES, ...ON])).toBe(true);
    });
});
