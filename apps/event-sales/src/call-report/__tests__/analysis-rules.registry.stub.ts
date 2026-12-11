import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { AnalysisRuleSpec } from '../analysis-rules/analysis-rules.registry';

/**
 * Перечень правил-заглушек для спек проводки правил разбора портала: блоки-
 * метки вместо текстов правил, версия холодного — 7. Подключается в
 * jest.mock реестра через jest.requireActual: фабрика мока не может
 * ссылаться на переменные вне себя.
 */

export const STUB_BLOCK = '\n\nПРАВИЛО-ЗАГЛУШКА ДЛЯ ХОЛОДНОГО';
export const STUB_CLASSIFY_BLOCK = '\n\nКЛАССИФИКАТОР-ЗАГЛУШКА';

export const STUB_RULE_SPECS: Readonly<
    Record<PortalAnalysisRuleCode, AnalysisRuleSpec>
> = {
    cold_demo: {
        version: 7,
        callTypes: ['cold'],
        block: STUB_BLOCK,
        classifyBlock: STUB_CLASSIFY_BLOCK,
    },
    connection_lost: {
        version: 1,
        callTypes: [],
        block: '',
        classifyBlock: '',
    },
    agreed_step: {
        version: 1,
        callTypes: [],
        block: '',
        classifyBlock: '',
    },
    cold_single: {
        version: 1,
        callTypes: [],
        block: '',
        classifyBlock: '',
    },
    no_question_norm: {
        version: 1,
        callTypes: [],
        block: '',
        classifyBlock: '',
    },
    client_story: {
        version: 1,
        callTypes: [],
        block: '',
        classifyBlock: '',
    },
};

/** Вид модуля заглушки — для jest.requireActual в фабрике мока. */
export interface AnalysisRulesRegistryStub {
    STUB_RULE_SPECS: typeof STUB_RULE_SPECS;
}
