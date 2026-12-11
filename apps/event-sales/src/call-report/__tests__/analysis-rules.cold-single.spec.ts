import {
    CALL_REPORT_CALL_TYPE_CODES,
    CALL_REPORT_COLD_SINGLE_CALL_TYPES,
    CALL_REPORT_TYPE_PROFILES,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { ANALYSIS_RULE_SPECS } from '../analysis-rules/analysis-rules.registry';
import {
    analysisRulesTagForType,
    callTypeProfileWithRules,
    callTypeTitleWithRules,
    promptRulesFor,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import { CALL_AGREED_STEP_BLOCK } from '../contracts/call-agreed-step.contract';
import { CALL_CLIENT_STORY_CLASSIFY_BLOCK } from '../contracts/call-client-story.contract';
import { CALL_COLD_DEMO_BLOCK } from '../contracts/call-cold-demo.contract';
import {
    CALL_COLD_SINGLE_CLASSIFY_BLOCK,
    CALL_COLD_SINGLE_PROFILE_FOCUS,
    CALL_COLD_SINGLE_PROFILE_TITLE,
    CALL_COLD_SINGLE_RULE_VERSION,
} from '../contracts/call-cold-single.contract';
import {
    callTypePriorWithRules,
    type CallTypePrior,
} from '../services/call-type-prior.util';

/**
 * Правило разбора портала «один холодный звонок» (cold_single, 11.12.2026):
 * подключение в перечне правил, тип задания (call считается cold), профиль
 * и название холодного, блок классификатора и приор CRM. Задания модели
 * целиком — в analysis-rules.cold-single.prompt.spec.
 */

const ON: PortalAnalysisRuleCode[] = ['cold_single'];
const OFF_SETS: (PortalAnalysisRuleCode[] | null | undefined)[] = [
    [],
    null,
    undefined,
    ['cold_demo', 'agreed_step', 'no_question_norm', 'client_story'],
];

/** Профиль типа в том виде, в каком его отдаёт реестр типов. */
const profileOf = (code: keyof typeof CALL_REPORT_TYPE_PROFILES) => ({
    code,
    title: `название ${code}`,
    ...CALL_REPORT_TYPE_PROFILES[code],
});

describe('правило разбора cold_single: подключение', () => {
    it('версия 1, тип задания — холодный, блока разбора нет, блок классификатора и поправка профиля — из контракта', () => {
        expect(CALL_COLD_SINGLE_RULE_VERSION).toBe(1);
        expect(ANALYSIS_RULE_SPECS.cold_single).toEqual({
            version: 1,
            callTypes: CALL_REPORT_COLD_SINGLE_CALL_TYPES,
            block: '',
            classifyBlock: CALL_COLD_SINGLE_CLASSIFY_BLOCK,
            profile: {
                title: CALL_COLD_SINGLE_PROFILE_TITLE,
                focus: CALL_COLD_SINGLE_PROFILE_FOCUS,
            },
        });
    });

    it('тексты правила — как их задал владелец', () => {
        expect(CALL_COLD_SINGLE_PROFILE_TITLE).toBe('Холодный звонок');
        expect(CALL_COLD_SINGLE_PROFILE_FOCUS).toBe(
            'Договориться о совместном показе системы на конкретные день и время. ' +
                'Если трубку взял секретарь или не тот человек — сначала выйти на пользователя или ЛПР.',
        );
        expect(
            CALL_COLD_SINGLE_CLASSIFY_BLOCK.startsWith(
                '\n\nПРАВИЛО ПОРТАЛА: ОДИН ХОЛОДНЫЙ ЗВОНОК.\n',
            ),
        ).toBe(true);
        // Переносы строк блока — пробелами: текст владельца одной фразой.
        expect(CALL_COLD_SINGLE_CLASSIFY_BLOCK.replace(/\s+/g, ' ')).toContain(
            'На этом портале тип call не используется. Любой звонок до показа ' +
                'системы, цель которого — договориться о демонстрации, относится ' +
                'к cold: первый он или повторный, с секретарём, пользователем или ЛПР.',
        );
    });

    it('блок классификатора: правило включено — блок; с «контекстом работы с клиентом» — перед ним', () => {
        expect(renderAnalysisRulesClassifyBlock(ON)).toBe(
            CALL_COLD_SINGLE_CLASSIFY_BLOCK,
        );
        expect(
            renderAnalysisRulesClassifyBlock(['client_story', 'cold_single']),
        ).toBe(
            CALL_COLD_SINGLE_CLASSIFY_BLOCK + CALL_CLIENT_STORY_CLASSIFY_BLOCK,
        );
        for (const rules of OFF_SETS) {
            expect(renderAnalysisRulesClassifyBlock(rules)).not.toContain(
                'ОДИН ХОЛОДНЫЙ ЗВОНОК',
            );
        }
    });
});

describe('правило разбора cold_single: тип задания и метка', () => {
    it('правило включено: задание call — это задание cold (правила, метка, блоки)', () => {
        expect(promptRulesFor(ON, 'call')).toEqual(['cold_single']);
        expect(promptRulesFor(ON, 'cold')).toEqual(['cold_single']);
        expect(analysisRulesTagForType(ON, 'call')).toBe('cold-single@1');
        expect(analysisRulesTagForType(ON, 'cold')).toBe('cold-single@1');
        // Блока в задании разбора у правила нет.
        expect(renderAnalysisRulesBlock(ON, 'call')).toBe('');
        expect(renderAnalysisRulesBlock(ON, 'cold')).toBe('');
    });

    it('с другими правилами: call получает блоки и метку холодного, в порядке перечня', () => {
        const rules: PortalAnalysisRuleCode[] = [
            'agreed_step',
            'cold_single',
            'cold_demo',
        ];
        expect(analysisRulesTagForType(rules, 'call')).toBe(
            analysisRulesTagForType(rules, 'cold'),
        );
        expect(analysisRulesTagForType(rules, 'call')).toBe(
            'cold-demo@1,agreed-step@4,cold-single@1',
        );
        expect(renderAnalysisRulesBlock(rules, 'call')).toBe(
            CALL_COLD_DEMO_BLOCK + CALL_AGREED_STEP_BLOCK,
        );
    });

    it('остальные типы и «тип не задан» правило не трогает: ни правила в задании, ни метки', () => {
        for (const code of CALL_REPORT_CALL_TYPE_CODES) {
            if (code === 'cold' || code === 'call') continue;
            expect(promptRulesFor(ON, code)).toEqual([]);
            expect(analysisRulesTagForType(ON, code)).toBeNull();
        }
        expect(promptRulesFor(ON, null)).toEqual([]);
        expect(analysisRulesTagForType(ON, undefined)).toBeNull();
    });

    it('правило выключено: метки cold-single нет ни у какого типа', () => {
        for (const rules of OFF_SETS) {
            for (const code of CALL_REPORT_CALL_TYPE_CODES) {
                expect(
                    analysisRulesTagForType(rules, code) ?? '',
                ).not.toContain('cold-single');
            }
        }
    });
});

describe('правило разбора cold_single: профиль и название типа', () => {
    it('правило включено: у холодного название «Холодный звонок» и своё «главное на этапе», остальное в профиле прежнее', () => {
        const cold = profileOf('cold');
        const patched = callTypeProfileWithRules(ON, 'cold', cold);

        expect(patched).toEqual({
            ...cold,
            title: 'Холодный звонок',
            focus: CALL_COLD_SINGLE_PROFILE_FOCUS,
        });
        expect(callTypeTitleWithRules(ON, 'cold')).toBe('Холодный звонок');
        // Тип call до задания не доходит, но и его название — холодного.
        expect(callTypeTitleWithRules(ON, 'call')).toBe('Холодный звонок');
    });

    it('правило включено: профиль и название остальных типов — как в реестре (тот же объект, названия нет)', () => {
        for (const code of CALL_REPORT_CALL_TYPE_CODES) {
            if (code === 'cold' || code === 'call') continue;
            const profile = profileOf(code);
            expect(callTypeProfileWithRules(ON, code, profile)).toBe(profile);
            expect(callTypeTitleWithRules(ON, code)).toBeNull();
        }
    });

    it('правило выключено: профиль — тот же объект, названия от правил нет', () => {
        for (const rules of [[], null, undefined, ['cold_demo']] as const) {
            for (const code of ['cold', 'call'] as const) {
                const profile = profileOf(code);
                expect(callTypeProfileWithRules(rules, code, profile)).toBe(
                    profile,
                );
                expect(callTypeTitleWithRules(rules, code)).toBeNull();
            }
        }
    });
});

describe('правило разбора cold_single: приор типа по CRM', () => {
    const prior = (callType: CallTypePrior['callType']): CallTypePrior => ({
        callType,
        strength: 'weak',
        reason: 'сделка на стадии «Новая»',
    });

    it('правило включено: ожидаемый тип call становится cold, сила и причина прежние', () => {
        expect(callTypePriorWithRules(prior('call'), ON)).toEqual({
            callType: 'cold',
            strength: 'weak',
            reason: 'сделка на стадии «Новая»',
        });
    });

    it('другой ожидаемый тип, приора нет, правило выключено — тот же объект', () => {
        const presentation = prior('presentation');
        expect(callTypePriorWithRules(presentation, ON)).toBe(presentation);
        expect(callTypePriorWithRules(null, ON)).toBeNull();
        const call = prior('call');
        for (const rules of OFF_SETS) {
            expect(callTypePriorWithRules(call, rules)).toBe(call);
        }
    });
});
