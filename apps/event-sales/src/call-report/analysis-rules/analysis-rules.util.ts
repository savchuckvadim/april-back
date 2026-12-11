import { coldSingleCallTypeOf } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    analysisRulesTagOf,
    hasAnalysisRule,
    PORTAL_ANALYSIS_RULE_CODES,
    PORTAL_ANALYSIS_RULE_TAGS,
    type PortalAnalysisRuleCode,
} from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    ANALYSIS_RULE_SPECS,
    type AnalysisRuleProfile,
} from './analysis-rules.registry';

/**
 * Правила разбора портала в задании модели (02.12.2026): блоки включённых
 * правил и метка правил для версий разбора. Метка ставится ТОЛЬКО разбору,
 * в задании которого блок правила реально был (тип задания — из перечня
 * правила): у презентации на портале с правилом холодного звонка метки нет.
 * Нет правил — пустые строки и null: задание и версии побайтно прежние.
 *
 * Тип задания считается по правилам портала: при правиле «один холодный
 * звонок» (cold_single) тип call — это cold, и блоки, профиль и метка
 * берутся для холодного.
 * Чистые функции без DI.
 */

/** Набор правил портала; null/undefined — правил нет (старые настройки). */
export type AnalysisRulesInput =
    | readonly PortalAnalysisRuleCode[]
    | null
    | undefined;

/** Включённые правила в порядке перечня. */
function enabledCodes(rules: AnalysisRulesInput): PortalAnalysisRuleCode[] {
    const enabled: readonly PortalAnalysisRuleCode[] = rules ?? [];
    return PORTAL_ANALYSIS_RULE_CODES.filter(code => enabled.includes(code));
}

/** Правило действует на тип звонка. */
const appliesTo = (
    code: PortalAnalysisRuleCode,
    callType: string | null | undefined,
): boolean =>
    typeof callType === 'string' &&
    (ANALYSIS_RULE_SPECS[code].callTypes as readonly string[]).includes(
        callType,
    );

/**
 * Включённые правила, которые меняют задание звонка типа `callType` (тип
 * задания — приор классификатора; слитый тип — как у холодного): их блоки
 * и поправки профиля идут в задание; тип не задан — ни одного.
 */
export function promptRulesFor(
    rules: AnalysisRulesInput,
    callType: string | null | undefined,
): PortalAnalysisRuleCode[] {
    const taskType = coldSingleCallTypeOf(callType, rules);
    return enabledCodes(rules).filter(code => appliesTo(code, taskType));
}

/**
 * Метка набора правил: «имя@версия» через запятую в порядке перечня; правил
 * нет — null.
 */
export function analysisRulesTagFor(rules: AnalysisRulesInput): string | null {
    return analysisRulesTagOf(rules, code => ANALYSIS_RULE_SPECS[code].version);
}

/**
 * Метка правил задания звонка типа `callType` — для `versions.rules` и
 * сохранённых проходов: только правила, блок которых в задании был.
 */
export function analysisRulesTagForType(
    rules: AnalysisRulesInput,
    callType: string | null | undefined,
): string | null {
    return analysisRulesTagFor(promptRulesFor(rules, callType));
}

/**
 * Блок правил портала для задания разбора звонка типа `callType`: блоки
 * включённых правил, которые действуют на этот тип, в порядке перечня. Тип
 * не задан или правил для него нет — пустая строка.
 */
export function renderAnalysisRulesBlock(
    rules: AnalysisRulesInput,
    callType: string | null,
): string {
    return promptRulesFor(rules, callType)
        .map(code => ANALYSIS_RULE_SPECS[code].block)
        .join('');
}

/**
 * Профиль типа звонка `callType` для задания разбора и пакета внешнего
 * агента: поправки включённых правил, которые действуют на этот тип, в
 * порядке перечня. Поправок нет — тот же объект.
 */
export function callTypeProfileWithRules<T extends AnalysisRuleProfile>(
    rules: AnalysisRulesInput,
    callType: string | null | undefined,
    profile: T,
): T {
    return promptRulesFor(rules, callType).reduce<T>((current, code) => {
        const patch = ANALYSIS_RULE_SPECS[code].profile;
        return patch ? { ...current, ...patch } : current;
    }, profile);
}

/**
 * Название типа звонка `callType`, которое ему дают правила портала (у
 * холодного при правиле «один холодный звонок»); правила названия не
 * меняют — null: название из справочника типов.
 */
export function callTypeTitleWithRules(
    rules: AnalysisRulesInput,
    callType: string | null | undefined,
): string | null {
    return promptRulesFor(rules, callType).reduce<string | null>(
        (title, code) => ANALYSIS_RULE_SPECS[code].profile?.title ?? title,
        null,
    );
}

/**
 * Блок правил портала для инструкции классификатора: тип звонка ещё не
 * известен, поэтому — блоки классификатора всех включённых правил. Нет —
 * пустая строка.
 */
export function renderAnalysisRulesClassifyBlock(
    rules: AnalysisRulesInput,
): string {
    return enabledCodes(rules)
        .map(code => ANALYSIS_RULE_SPECS[code].classifyBlock)
        .join('');
}

/**
 * Тип звонка уточнён синтезом, и правило к разбору не применяется (строка в
 * журнал; обнулять ничего не нужно):
 * - блок правила был в задании (тип задания из перечня), а окончательный
 *   тип из перечня вышел;
 * - правило включено и действует на окончательный тип, но блока в задании
 *   не было (тип задания вне перечня, классификатор промолчал или выключен).
 * Расхождений нет — пустой список.
 */
export function analysisRulesTypeShiftNotes(input: {
    rules: AnalysisRulesInput;
    rulesTag: string | null | undefined;
    taskCallType: string | null;
    finalCallType: string | null;
}): string[] {
    const { rulesTag, taskCallType, finalCallType } = input;
    const notes: string[] = [];
    for (const code of PORTAL_ANALYSIS_RULE_CODES) {
        const name = PORTAL_ANALYSIS_RULE_TAGS[code];
        const inTask = hasAnalysisRule(rulesTag, code);
        const final = appliesTo(code, finalCallType);
        if (inTask && !final) {
            notes.push(
                `правило «${name}» было в задании (тип «${taskCallType ?? '—'}»), ` +
                    `но окончательный тип «${finalCallType ?? '—'}» вне правила — к разбору не применяется`,
            );
        } else if (
            !inTask &&
            final &&
            enabledCodes(input.rules).includes(code)
        ) {
            notes.push(
                `правило «${name}» включено, но блока в задании не было (тип задания ` +
                    `«${taskCallType ?? '—'}») — к разбору с окончательным типом «${finalCallType ?? '—'}» не применяется`,
            );
        }
    }
    return notes;
}
