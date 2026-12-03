import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { renderPresentationStrictnessBlock } from '../contracts/call-deep-analysis.contract';
import type { EffectiveCallReportSettings } from '../services/call-report-settings.service';
import {
    analysisRulesTagForType,
    renderAnalysisRulesBlock,
} from './analysis-rules.util';

/**
 * Поправки задания разбора из настроек портала — строгость презентации и
 * правила разбора — одним чтением настроек: блок правил в задании и метка
 * правил в версиях берутся из одного и того же набора.
 */
export interface PortalPromptSettings {
    /** Блок строгости презентации; strict — пустая строка. */
    strictnessBlock: string;
    /** Включённые правила разбора портала; пусто — правил нет. */
    rules: readonly PortalAnalysisRuleCode[];
}

/** Правила портала в задании звонка одного типа. */
export interface PortalRulesPrompt {
    /** Блок правил для задания; правил для типа нет — пустая строка. */
    block: string;
    /**
     * Метка правил, блок которых в задании был, — для версий разбора и
     * сохранённых проходов; блока нет — null.
     */
    rulesTag: string | null;
}

/** Настройки не прочитались: задание без поправок портала, как раньше. */
export const NO_PORTAL_PROMPT_SETTINGS: PortalPromptSettings = {
    strictnessBlock: '',
    rules: [],
};

/** Поправки задания по эффективным настройкам портала. */
export function portalPromptSettingsOf(
    settings: Pick<
        EffectiveCallReportSettings,
        'presentationStrictness' | 'analysisRules'
    >,
): PortalPromptSettings {
    // Настройки без поля (чтение старого вида) — правил нет.
    const rules: readonly PortalAnalysisRuleCode[] =
        settings.analysisRules ?? [];
    return {
        strictnessBlock: renderPresentationStrictnessBlock(
            settings.presentationStrictness,
        ),
        rules,
    };
}

/** Блок и метка правил портала для задания звонка типа `callType`. */
export function portalRulesPromptFor(
    portal: Pick<PortalPromptSettings, 'rules'>,
    callType: string | null,
): PortalRulesPrompt {
    return {
        block: renderAnalysisRulesBlock(portal.rules, callType),
        rulesTag: analysisRulesTagForType(portal.rules, callType),
    };
}
