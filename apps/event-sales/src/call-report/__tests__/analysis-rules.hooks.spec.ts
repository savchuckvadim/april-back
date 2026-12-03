import { Logger } from '@nestjs/common';
import {
    analysisRulesTagFor,
    analysisRulesTagForType,
    promptRulesFor,
    renderAnalysisRulesBlock,
    renderAnalysisRulesClassifyBlock,
} from '../analysis-rules/analysis-rules.util';
import {
    NO_PORTAL_PROMPT_SETTINGS,
    portalPromptSettingsOf,
    portalRulesPromptFor,
} from '../analysis-rules/portal-prompt.util';
import {
    makeDeepService,
    makeFocusService,
    persisted,
    POLYANSKY_RESOLVED,
    RULES_DOMAIN,
    systemOf,
} from './analysis-rules.fixture';
import {
    STUB_BLOCK as BLOCK,
    STUB_CLASSIFY_BLOCK as CLASSIFY_BLOCK,
    type AnalysisRulesRegistryStub,
} from './analysis-rules.registry.stub';

/**
 * Точки подключения правил разбора портала (02.12.2026) — проводка без
 * содержания правила: перечень подменён правилом-заглушкой с блоками-
 * метками. Блок разбора доходит до каждого прохода, синтеза, прохода
 * методики и цельного разбора — только у типов правила; метка правил — до
 * разбора и сохранённых проходов. Классификатор — analysis-rules.classify.
 */

jest.mock('../analysis-rules/analysis-rules.registry', () => ({
    ANALYSIS_RULE_SPECS: jest.requireActual<AnalysisRulesRegistryStub>(
        './analysis-rules.registry.stub',
    ).STUB_RULE_SPECS,
}));

const WITH_RULES = {
    presentationStrictness: 'strict',
    analysisRules: ['cold_demo'],
};
const NO_RULES = { presentationStrictness: 'strict', analysisRules: [] };

const FOCUS_SCHEMAS = [
    'call_focus_form',
    'call_focus_content',
    'call_focus_movement',
    'call_focus_closing',
    'call_focus_synthesis',
];

describe('правила разбора: функции блоков и метки', () => {
    it('блок разбора — только у типов правила; правил нет или тип не задан — пусто', () => {
        expect(renderAnalysisRulesBlock(['cold_demo'], 'cold')).toBe(BLOCK);
        expect(renderAnalysisRulesBlock(['cold_demo'], 'presentation')).toBe(
            '',
        );
        expect(renderAnalysisRulesBlock(['cold_demo'], null)).toBe('');
        expect(renderAnalysisRulesBlock([], 'cold')).toBe('');
        expect(renderAnalysisRulesBlock(null, 'cold')).toBe('');
        expect(renderAnalysisRulesBlock(undefined, 'cold')).toBe('');
    });

    it('блок классификатора — при включённом правиле; правил нет — пусто', () => {
        expect(renderAnalysisRulesClassifyBlock(['cold_demo'])).toBe(
            CLASSIFY_BLOCK,
        );
        expect(renderAnalysisRulesClassifyBlock([])).toBe('');
        expect(renderAnalysisRulesClassifyBlock(undefined)).toBe('');
    });

    it('метка — версия правила из его описания; правил нет — null', () => {
        expect(analysisRulesTagFor(['cold_demo'])).toBe('cold-demo@7');
        expect(analysisRulesTagFor([])).toBeNull();
        expect(analysisRulesTagFor(undefined)).toBeNull();
    });

    it('метка задания — только правила, блок которых в задании этого типа был', () => {
        expect(analysisRulesTagForType(['cold_demo'], 'cold')).toBe(
            'cold-demo@7',
        );
        for (const callType of ['presentation', 'other', null]) {
            expect(analysisRulesTagForType(['cold_demo'], callType)).toBeNull();
        }
        expect(analysisRulesTagForType([], 'cold')).toBeNull();
        expect(promptRulesFor(['cold_demo'], 'cold')).toEqual(['cold_demo']);
        expect(promptRulesFor(['cold_demo'], 'presentation')).toEqual([]);
    });

    it('поправки задания из настроек: настройки старого вида (без поля) — правил нет', () => {
        expect(
            portalPromptSettingsOf({
                presentationStrictness: 'strict',
            } as never),
        ).toEqual(NO_PORTAL_PROMPT_SETTINGS);
        const portal = portalPromptSettingsOf({
            presentationStrictness: 'strict',
            analysisRules: ['cold_demo'],
        });
        expect(portal).toEqual({ strictnessBlock: '', rules: ['cold_demo'] });
        expect(portalRulesPromptFor(portal, 'cold')).toEqual({
            block: BLOCK,
            rulesTag: 'cold-demo@7',
        });
        expect(portalRulesPromptFor(portal, 'presentation')).toEqual({
            block: '',
            rulesTag: null,
        });
    });
});

describe('правила разбора: проводка в задания модели', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('фокус-разбор холодного: блок в каждом проходе, синтезе и проходе методики; метка — в разборе', async () => {
        const { service, calls } = makeFocusService(WITH_RULES, {
            methodology: POLYANSKY_RESOLVED,
        });

        const dto = await service.run(RULES_DOMAIN, 'текст', 'cold');

        for (const schema of [...FOCUS_SCHEMAS, 'call_focus_methodology']) {
            expect(systemOf(calls, schema)).toContain(BLOCK);
        }
        expect(dto?.rulesTag).toBe('cold-demo@7');
    });

    it('фокус-разбор презентации при включённом правиле: ни блока, ни метки — блока в задании не было', async () => {
        const { service, calls } = makeFocusService(WITH_RULES);

        const dto = await service.run(RULES_DOMAIN, 'текст', 'presentation');

        for (const call of calls) expect(call.system).not.toContain(BLOCK);
        expect(persisted(dto)).not.toHaveProperty('rulesTag');
    });

    it('без правил — ни блока, ни метки', async () => {
        const { service, calls } = makeFocusService(NO_RULES);

        const dto = await service.run(RULES_DOMAIN, 'текст', 'cold');

        for (const call of calls) expect(call.system).not.toContain(BLOCK);
        expect(persisted(dto)).not.toHaveProperty('rulesTag');
    });

    it('настройки не прочитались — разбор без поправок и без метки', async () => {
        const { service, calls, reportSettings } = makeFocusService(WITH_RULES);
        reportSettings.resolve.mockRejectedValue(new Error('db down'));

        const dto = await service.run(RULES_DOMAIN, 'текст', 'cold');

        for (const call of calls) expect(call.system).not.toContain(BLOCK);
        expect(persisted(dto)).not.toHaveProperty('rulesTag');
    });

    it('неполный разбор уносит метку правил в сохранённых проходах', async () => {
        const { service, llm } = makeFocusService(WITH_RULES);
        llm.structuredCompletionWithUsage.mockImplementation(
            (_system: string, _user: string, schema: string) =>
                schema === 'call_focus_synthesis'
                    ? Promise.reject(new Error('модель молчит'))
                    : Promise.resolve({
                          result: { sections: [] },
                          usage: {
                              promptTokens: 1,
                              completionTokens: 1,
                              totalTokens: 2,
                          },
                          model: 'bitrix/bitrixgpt-5.5',
                      }),
        );

        const dto = await service.run(RULES_DOMAIN, 'текст', 'cold');

        expect(dto?.extra?.focusPasses).toMatchObject({ rules: 'cold-demo@7' });
    });

    it('проверка черновика методики: блок у прохода методики холодного; поправка «потребности не оценивались» — как у штатного разбора', async () => {
        const { service, calls } = makeFocusService(WITH_RULES);

        const cold = await service.runMethodologyPass(
            RULES_DOMAIN,
            'текст',
            'cold',
            POLYANSKY_RESOLVED,
        );

        expect(systemOf(calls, 'call_focus_methodology')).toContain(BLOCK);
        expect(cold?.needsNotAssessed).toBe(true);

        const none = await makeFocusService(
            NO_RULES,
        ).service.runMethodologyPass(
            RULES_DOMAIN,
            'текст',
            'cold',
            POLYANSKY_RESOLVED,
        );
        expect(none).not.toHaveProperty('needsNotAssessed');
    });

    it('цельный разбор: блок у холодного, нет у презентации; метка — в разборе', async () => {
        const cold = makeDeepService(WITH_RULES);
        const coldDto = await cold.service.run(RULES_DOMAIN, 'текст', 'cold');
        expect(systemOf(cold.calls, 'call_deep_analysis')).toContain(BLOCK);
        expect(coldDto?.rulesTag).toBe('cold-demo@7');

        const presentation = makeDeepService(WITH_RULES);
        await presentation.service.run(RULES_DOMAIN, 'текст', 'presentation');
        expect(
            systemOf(presentation.calls, 'call_deep_analysis'),
        ).not.toContain(BLOCK);

        const none = makeDeepService(NO_RULES);
        const noneDto = await none.service.run(RULES_DOMAIN, 'текст', 'cold');
        expect(systemOf(none.calls, 'call_deep_analysis')).not.toContain(BLOCK);
        expect(persisted(noneDto)).not.toHaveProperty('rulesTag');
    });
});
