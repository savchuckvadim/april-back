import type { CallReportCallTypeCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';

/**
 * Что каждое правило разбора портала (перечень — portal-analysis-rules.types
 * в portal-lib) добавляет к заданию модели. Тип Record не даёт завести код в
 * перечне без записи здесь. Текст блока и версия правила живут в его
 * контракте (contracts/call-<правило>.contract.ts), страховка кодом — в
 * agent-gate.
 */
export interface AnalysisRuleSpec {
    /**
     * Версия правила — в метке версий разбора («имя@версия»). Поднимается при
     * правке текста блока: сохранённые проходы прежней версии не смешиваются
     * с новыми.
     */
    version: number;
    /** Типы звонков, задание разбора которых получает блок правила. */
    callTypes: readonly CallReportCallTypeCode[];
    /**
     * Блок задания разбора звонка этих типов: фокус-проходы, синтез, проход
     * методики и цельный разбор. Пустая строка — в задание разбора правило
     * ничего не пишет.
     */
    block: string;
    /**
     * Блок инструкции классификатора — тип звонка там ещё не известен, блок
     * идёт при включённом правиле. Пустая строка — классификатор правила не
     * видит.
     */
    classifyBlock: string;
}

/** Правила разбора портала: точка подключения каждого кода перечня. */
export const ANALYSIS_RULE_SPECS: Readonly<
    Record<PortalAnalysisRuleCode, AnalysisRuleSpec>
> = {
    // Холодный звонок — цель показ: блок задания и страховка — отдельным
    // шагом; пока правило в задание ничего не пишет.
    cold_demo: { version: 1, callTypes: [], block: '', classifyBlock: '' },
};
