import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_CALL_TYPE_CODES,
    CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES,
    CALL_REPORT_TYPE_PROFILES,
    type CallReportCallTypeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { ANALYSIS_RULE_SPECS } from '../analysis-rules/analysis-rules.registry';
import {
    analysisRulesTagForType,
    callTypeProfileWithRules,
    callTypeTitleWithRules,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import { CALL_AGREED_STEP_BLOCK } from '../contracts/call-agreed-step.contract';
import { CALL_CLIENT_STORY_BLOCK } from '../contracts/call-client-story.contract';
import { renderCallTypeProfile } from '../contracts/call-deep-analysis.contract';
import {
    CALL_NO_QUESTION_NORM_BLOCK,
    CALL_NO_QUESTION_NORM_RULE_VERSION,
} from '../contracts/call-no-question-norm.contract';
import {
    makeDeepService,
    makeFocusService,
    persisted,
    RULES_DOMAIN,
    type CapturedLlmCall,
} from './analysis-rules.fixture';
import {
    PROMPT_SCENARIO_NAMES,
    scenarioCalls,
} from './analysis-rules.prompt-scenarios';

/**
 * Правило разбора портала «нормы числа вопросов нет» (no_question_norm,
 * 11.12.2026): в профиле типа «Норма числа его вопросов: не нормируется» и
 * блок правила в задании — у всех типов, где норма была задана; задание
 * остальных типов и порталов без правила прежнее. Метка — «no-question-norm@1».
 */

const ON = ['no_question_norm'] as const;
const RULE = { analysisRules: [...ON] };
const NOT_NORMED = 'Норма числа его вопросов: не нормируется.';
const NORM_LINE = /Норма числа его вопросов: \d+-\d+\./;

/** Типы без нормы во встроенном профиле — правило их не касается. */
const UNTOUCHED = CALL_REPORT_CALL_TYPE_CODES.filter(
    code =>
        !(
            CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES as readonly string[]
        ).includes(code),
);

const profileOf = (code: CallReportCallTypeCode) => ({
    code,
    title: `название ${code}`,
    ...CALL_REPORT_TYPE_PROFILES[code],
});

/** Задание без правила, переписанное так, как его меняет правило. */
const withRuleTexts = (call: CapturedLlmCall): CapturedLlmCall => ({
    ...call,
    system: call.system.replace(NORM_LINE, NOT_NORMED),
});

/** Задание с правилом без блока правила. */
const withoutBlock = (call: CapturedLlmCall): CapturedLlmCall => ({
    ...call,
    system: call.system.replace(CALL_NO_QUESTION_NORM_BLOCK, ''),
});

describe('правило разбора no_question_norm: подключение', () => {
    it('версия 1, типы с нормой числа вопросов, блок разбора и поправка профиля; классификатора правило не трогает', () => {
        expect(CALL_NO_QUESTION_NORM_RULE_VERSION).toBe(1);
        expect(ANALYSIS_RULE_SPECS.no_question_norm).toEqual({
            version: 1,
            callTypes: CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES,
            block: CALL_NO_QUESTION_NORM_BLOCK,
            classifyBlock: '',
            profile: { questionsNorm: null },
        });
        expect(renderAnalysisRulesClassifyBlock(ON)).toBe('');
    });

    it('текст блока — как его задал владелец', () => {
        expect(
            CALL_NO_QUESTION_NORM_BLOCK.startsWith(
                '\n\nПРАВИЛО ПОРТАЛА: НОРМЫ ЧИСЛА ВОПРОСОВ НЕТ.\n',
            ),
        ).toBe(true);
        expect(CALL_NO_QUESTION_NORM_BLOCK.replace(/\s+/g, ' ')).toContain(
            'Число вопросов менеджера не оценивай и не упоминай как достоинство ' +
                'или недостаток. Оценивай, какую информацию менеджер выяснил и ' +
                'что ещё осталось выяснить.',
        );
    });

    it('блок и метка «no-question-norm@1» — у типов правила; у остальных и без типа — ничего', () => {
        for (const code of CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES) {
            expect(renderAnalysisRulesBlock(ON, code)).toBe(
                CALL_NO_QUESTION_NORM_BLOCK,
            );
            expect(analysisRulesTagForType(ON, code)).toBe(
                'no-question-norm@1',
            );
        }
        for (const code of [...UNTOUCHED, null]) {
            expect(renderAnalysisRulesBlock(ON, code)).toBe('');
            expect(analysisRulesTagForType(ON, code)).toBeNull();
        }
    });

    it('с другими правилами: после «итогов — договорённости», перед «контекстом работы с клиентом»', () => {
        const rules = [
            'client_story',
            'no_question_norm',
            'agreed_step',
        ] as const;
        expect(renderAnalysisRulesBlock(rules, 'presentation')).toBe(
            CALL_AGREED_STEP_BLOCK +
                CALL_NO_QUESTION_NORM_BLOCK +
                CALL_CLIENT_STORY_BLOCK,
        );
        expect(analysisRulesTagForType(rules, 'presentation')).toBe(
            'agreed-step@4,no-question-norm@1,client-story@1',
        );
        // Вместе с «одним холодным звонком» тип call — холодный без нормы.
        expect(
            analysisRulesTagForType(
                ['no_question_norm', 'cold_single'],
                'call',
            ),
        ).toBe('cold-single@1,no-question-norm@1');
    });
});

describe('правило разбора no_question_norm: профиль типа', () => {
    it('правило включено: у каждого типа правила норма вопросов — «не нормируется», остальное в профиле прежнее', () => {
        for (const code of CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES) {
            const profile = profileOf(code);
            expect(profile.questionsNorm).not.toBeNull();
            const patched = callTypeProfileWithRules(ON, code, profile);

            expect(patched).toEqual({ ...profile, questionsNorm: null });
            expect(renderCallTypeProfile(patched)).toContain(NOT_NORMED);
            expect(renderCallTypeProfile(patched)).toBe(
                renderCallTypeProfile(profile).replace(NORM_LINE, NOT_NORMED),
            );
            // Название типа правило не меняет.
            expect(callTypeTitleWithRules(ON, code)).toBeNull();
        }
    });

    it('у всех встроенных типов на портале с правилом в задании «не нормируется»', () => {
        for (const code of CALL_REPORT_CALL_TYPE_CODES) {
            expect(
                renderCallTypeProfile(
                    callTypeProfileWithRules(ON, code, profileOf(code)),
                ),
            ).toContain(NOT_NORMED);
        }
    });

    it('типы без нормы и портал без правила: профиль — тот же объект', () => {
        for (const code of UNTOUCHED) {
            const profile = profileOf(code);
            expect(callTypeProfileWithRules(ON, code, profile)).toBe(profile);
        }
        for (const rules of [[], null, undefined, ['cold_single']] as const) {
            const profile = profileOf('presentation');
            expect(
                callTypeProfileWithRules(rules, 'presentation', profile),
            ).toBe(profile);
        }
    });

    it('с «одним холодным звонком»: у холодного и название, и «главное на этапе», и норма без числа', () => {
        const patched = callTypeProfileWithRules(
            ['no_question_norm', 'cold_single'],
            'call',
            profileOf('cold'),
        );

        expect(patched.title).toBe('Холодный звонок');
        expect(patched.questionsNorm).toBeNull();
        expect(patched.talkRatioNorm).toEqual(
            CALL_REPORT_TYPE_PROFILES.cold.talkRatioNorm,
        );
    });
});

describe('правило разбора no_question_norm: задания модели', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it.each(PROMPT_SCENARIO_NAMES)(
        '%s: прежнее задание, норма вопросов — «не нормируется», плюс блок правила ровно раз',
        async name => {
            const base = await scenarioCalls(name, {});
            const ruled = await scenarioCalls(name, RULE);

            expect(ruled.length).toBeGreaterThan(0);
            for (const call of ruled) {
                expect(
                    call.system.split(CALL_NO_QUESTION_NORM_BLOCK),
                ).toHaveLength(2);
                expect(call.system).not.toMatch(NORM_LINE);
            }
            expect(ruled.map(withoutBlock)).toEqual(base.map(withRuleTexts));
        },
    );

    it('приглашение на мероприятие: норма была — блок и «не нормируется»; метка в разборе', async () => {
        const { service, calls } = makeFocusService({
            presentationStrictness: 'strict',
            ...RULE,
        });
        const dto = persisted(
            await service.run(RULES_DOMAIN, 'текст', 'event_invite'),
        );

        expect(dto.rulesTag).toBe('no-question-norm@1');
        expect(calls.length).toBeGreaterThan(0);
        for (const call of calls) {
            expect(call.system).toContain(CALL_NO_QUESTION_NORM_BLOCK);
            expect(call.system).not.toMatch(NORM_LINE);
        }
        expect(calls.some(call => call.system.includes(NOT_NORMED))).toBe(true);
    });

    it.each(['payment', 'other'])(
        'тип %s (нормы не было): задание побайтно как без правила, метки нет — фокус и цельный разбор',
        async callType => {
            const settings = { presentationStrictness: 'strict' };
            const focusBase = makeFocusService(settings);
            const focusRuled = makeFocusService({ ...settings, ...RULE });
            await focusBase.service.run(RULES_DOMAIN, 'текст', callType);
            const focusDto = persisted(
                await focusRuled.service.run(RULES_DOMAIN, 'текст', callType),
            );
            const deepBase = makeDeepService(settings);
            const deepRuled = makeDeepService({ ...settings, ...RULE });
            await deepBase.service.run(RULES_DOMAIN, 'текст', callType);
            const deepDto = persisted(
                await deepRuled.service.run(RULES_DOMAIN, 'текст', callType),
            );

            expect(focusRuled.calls).toEqual(focusBase.calls);
            expect(deepRuled.calls).toEqual(deepBase.calls);
            expect(focusDto).not.toHaveProperty('rulesTag');
            expect(deepDto).not.toHaveProperty('rulesTag');
        },
    );

    it('цельный разбор: метка «no-question-norm@1» у типа правила', async () => {
        const { service } = makeDeepService({
            presentationStrictness: 'strict',
            ...RULE,
        });
        const dto = persisted(
            await service.run(RULES_DOMAIN, 'текст', 'presentation'),
        );

        expect(dto.rulesTag).toBe('no-question-norm@1');
    });
});
