import {
    CALL_REPORT_COLD_SINGLE_CALL_TYPE,
    CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE,
    CALL_REPORT_COLD_SINGLE_TITLE,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-cold-single.util';
import { CALL_REPORT_CALL_TYPE_CODES } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-smart.type';
import {
    PORTAL_ANALYSIS_RULE,
    PORTAL_ANALYSIS_RULE_CODES,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    callTypeTitleForPortal,
    callTypeTitleOf,
} from '../model/dictionary-titles.util';

/**
 * Название типа звонка с учётом правил разбора портала. Правило «один
 * холодный звонок»: холодный звонок и слитый с ним тип call называются
 * «Холодный звонок»; без правила название — из справочника смарта.
 */
describe('callTypeTitleForPortal — название типа звонка на портале', () => {
    const ON: PortalAnalysisRuleCode[] = [PORTAL_ANALYSIS_RULE.coldSingle];
    const MERGED: readonly string[] = [
        CALL_REPORT_COLD_SINGLE_CALL_TYPE,
        CALL_REPORT_COLD_SINGLE_MERGED_CALL_TYPE,
    ];
    const OTHER_RULES = PORTAL_ANALYSIS_RULE_CODES.filter(
        code => code !== PORTAL_ANALYSIS_RULE.coldSingle,
    );

    it('с правилом cold и call называются «Холодный звонок»', () => {
        expect(callTypeTitleForPortal('cold', ON)).toBe(
            CALL_REPORT_COLD_SINGLE_TITLE,
        );
        expect(callTypeTitleForPortal('call', ON)).toBe(
            CALL_REPORT_COLD_SINGLE_TITLE,
        );
        expect(CALL_REPORT_COLD_SINGLE_TITLE).toBe('Холодный звонок');
    });

    it('с правилом остальные типы и чужой код — как в справочнике', () => {
        for (const code of CALL_REPORT_CALL_TYPE_CODES) {
            if (MERGED.includes(code)) continue;
            expect(callTypeTitleForPortal(code, ON)).toBe(
                callTypeTitleOf(code),
            );
        }
        expect(callTypeTitleForPortal('x', ON)).toBe('x');
    });

    const WITHOUT_RULE: ReadonlyArray<
        readonly [string, readonly PortalAnalysisRuleCode[] | null | undefined]
    > = [
        ['правила не переданы', undefined],
        ['правил нет (null)', null],
        ['набор пуст', []],
        ['включены только другие правила', OTHER_RULES],
    ];

    it.each(WITHOUT_RULE)(
        'без правила (%s) название — из справочника',
        (_name, rules) => {
            for (const code of [...CALL_REPORT_CALL_TYPE_CODES, 'x']) {
                expect(callTypeTitleForPortal(code, rules)).toBe(
                    callTypeTitleOf(code),
                );
            }
            expect(callTypeTitleForPortal('cold', rules)).toBe(
                'Холодный (выход на ЛПР)',
            );
            expect(callTypeTitleForPortal('call', rules)).toBe(
                'Звонок (цель — презентация)',
            );
        },
    );

    it('правило вместе с другими правилами действует так же', () => {
        expect(
            callTypeTitleForPortal('call', [...PORTAL_ANALYSIS_RULE_CODES]),
        ).toBe(CALL_REPORT_COLD_SINGLE_TITLE);
    });
});
