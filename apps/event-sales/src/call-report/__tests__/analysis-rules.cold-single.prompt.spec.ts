import { Logger } from '@nestjs/common';
import {
    CALL_REPORT_TYPE_PROFILES,
    callReportCallTypeTitle,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    CALL_COLD_SINGLE_CLASSIFY_BLOCK,
    CALL_COLD_SINGLE_PROFILE_FOCUS,
} from '../contracts/call-cold-single.contract';
import {
    makeDeepService,
    makeFocusService,
    persisted,
    RULES_DOMAIN,
    RULES_FOCUS_RESPONSES,
    type CapturedLlmCall,
} from './analysis-rules.fixture';
import {
    PROMPT_SCENARIO_NAMES,
    scenarioCalls,
    type PromptScenarioName,
} from './analysis-rules.prompt-scenarios';

/**
 * Правило портала «один холодный звонок» (cold_single, 11.12.2026) в
 * заданиях модели на всех путях (фокус-проходы, синтез, проход методики,
 * цельный разбор):
 * - задание холодного — прежнее, кроме названия этапа и «главного на этапе»
 *   в профиле типа и названия типа в сообщении;
 * - задание звонка типа call — побайтно задание холодного (тип слит);
 * - задание остальных типов — побайтно как без правила;
 * - разбор несёт тип cold и метку «cold-single@1»; тип, уточнённый синтезом
 *   до call, тоже становится cold.
 * Что без правил задание прежнее — analysis-rules.prompt-fingerprint.spec.
 */

const RULE = { analysisRules: ['cold_single'] };
const COLD_TITLE = callReportCallTypeTitle('cold');
/** Шапка профиля холодного без правила и с правилом. */
const BASE_HEAD =
    `ЭТАП РАЗГОВОРА: ${COLD_TITLE}\n` +
    `Главное на этом этапе: ${CALL_REPORT_TYPE_PROFILES.cold.focus}\n`;
const RULE_HEAD =
    'ЭТАП РАЗГОВОРА: Холодный звонок\n' +
    `Главное на этом этапе: ${CALL_COLD_SINGLE_PROFILE_FOCUS}\n`;

const COLD_SCENARIOS = PROMPT_SCENARIO_NAMES.filter(name =>
    name.split(':')[1].startsWith('cold'),
);
const CALL_SCENARIOS = PROMPT_SCENARIO_NAMES.filter(name =>
    name.split(':')[1].startsWith('call'),
);
const OTHER_SCENARIOS = PROMPT_SCENARIO_NAMES.filter(
    name => !COLD_SCENARIOS.includes(name) && !CALL_SCENARIOS.includes(name),
);

/** Сценарий холодного с теми же условиями, что у сценария call. */
const coldTwinOf = (name: PromptScenarioName): PromptScenarioName =>
    name.replace(':call', ':cold') as PromptScenarioName;

/** Задание без правила, переписанное так, как его меняет правило. */
const withRuleTexts = (call: CapturedLlmCall): CapturedLlmCall => ({
    ...call,
    system: call.system.replace(BASE_HEAD, RULE_HEAD),
    user: call.user.replace(
        `Тип звонка по классификатору: ${COLD_TITLE} `,
        'Тип звонка по классификатору: Холодный звонок ',
    ),
});

describe('правило cold_single: задания модели', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('сценарии разбиты на холодные, call и остальные — ни один не потерян', () => {
        expect(COLD_SCENARIOS.length).toBeGreaterThan(0);
        expect(CALL_SCENARIOS.length).toBeGreaterThan(0);
        expect(OTHER_SCENARIOS.length).toBeGreaterThan(0);
        expect(COLD_TITLE).toBe('Холодный (выход на ЛПР)');
    });

    it.each(COLD_SCENARIOS)(
        '%s: задание — прежнее, кроме названия этапа и «главного на этапе» холодного',
        async name => {
            const base = await scenarioCalls(name, {});
            const ruled = await scenarioCalls(name, RULE);

            expect(ruled).toEqual(base.map(withRuleTexts));
            // Профиль типа есть хотя бы в одном задании, название типа —
            // в каждом сообщении; блок классификатора в разбор не идёт.
            expect(ruled.some(call => call.system.includes(RULE_HEAD))).toBe(
                true,
            );
            for (const call of ruled) {
                expect(call.system).not.toContain(BASE_HEAD);
                expect(call.system).not.toContain(
                    CALL_COLD_SINGLE_CLASSIFY_BLOCK,
                );
                expect(call.user).toContain(
                    'Тип звонка по классификатору: Холодный звонок ' +
                        '(код для поля callType: cold).',
                );
            }
        },
    );

    it.each(CALL_SCENARIOS)(
        '%s: звонок типа call разбирается побайтно как холодный',
        async name => {
            const asCall = await scenarioCalls(name, RULE);
            const asCold = await scenarioCalls(coldTwinOf(name), RULE);

            expect(asCall.length).toBeGreaterThan(0);
            expect(asCall).toEqual(asCold);
        },
    );

    it.each(OTHER_SCENARIOS)(
        '%s: задание остальных типов — побайтно как без правила',
        async name => {
            expect(await scenarioCalls(name, RULE)).toEqual(
                await scenarioCalls(name, {}),
            );
        },
    );
});

describe('правило cold_single: тип и метка разбора', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const SETTINGS = { presentationStrictness: 'strict', ...RULE };
    const PLAIN = { presentationStrictness: 'strict', analysisRules: [] };
    /** Синтез уточнил тип до call. */
    const REFINED_TO_CALL = {
        ...RULES_FOCUS_RESPONSES,
        call_focus_synthesis: {
            summary: 'Итог',
            score: 6,
            callTypeRefined: 'call',
        },
    };

    it.each(['call', 'cold'])(
        'фокус-разбор, тип задания %s: разбор — cold с меткой «cold-single@1»',
        async given => {
            const { service } = makeFocusService(SETTINGS);
            const dto = persisted(
                await service.run(RULES_DOMAIN, 'текст', given),
            );

            expect(dto.callType).toBe('cold');
            expect(dto.rulesTag).toBe('cold-single@1');
            expect(dto.taskCallType ?? 'cold').toBe('cold');
        },
    );

    it('фокус-разбор: тип, уточнённый синтезом до call, становится cold; без правила остаётся call', async () => {
        const ruled = makeFocusService(SETTINGS, {
            responses: REFINED_TO_CALL,
        });
        const merged = await ruled.service.run(RULES_DOMAIN, 'текст', 'other');
        expect(merged?.callTypeRefined).toBe('cold');

        const plain = makeFocusService(PLAIN, { responses: REFINED_TO_CALL });
        const raw = await plain.service.run(RULES_DOMAIN, 'текст', 'other');
        expect(raw?.callTypeRefined).toBe('call');
    });

    it('цельный разбор, тип задания call: разбор — cold с меткой «cold-single@1»', async () => {
        const { service } = makeDeepService(SETTINGS);
        const dto = persisted(await service.run(RULES_DOMAIN, 'текст', 'call'));

        expect(dto.callType).toBe('cold');
        expect(dto.rulesTag).toBe('cold-single@1');
    });

    it('без правила тип call остаётся call, метки нет — на обоих путях', async () => {
        const focus = persisted(
            await makeFocusService(PLAIN).service.run(
                RULES_DOMAIN,
                'текст',
                'call',
            ),
        );
        const deep = persisted(
            await makeDeepService(PLAIN).service.run(
                RULES_DOMAIN,
                'текст',
                'call',
            ),
        );
        for (const dto of [focus, deep]) {
            expect(dto.callType).toBe('call');
            expect(dto).not.toHaveProperty('rulesTag');
        }
    });

    it('настройки одного разбора читаются один раз', async () => {
        const { service, reportSettings } = makeFocusService(SETTINGS);
        await service.run(RULES_DOMAIN, 'текст', 'call');

        expect(reportSettings.resolve).toHaveBeenCalledTimes(1);
    });
});
