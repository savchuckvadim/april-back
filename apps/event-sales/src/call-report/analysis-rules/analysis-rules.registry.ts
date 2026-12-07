import { CALL_REPORT_CHECKLIST_LOST_CALL_TYPES } from '@lib/call-lib';
import {
    CALL_REPORT_AGREED_STEP_CALL_TYPES,
    CALL_REPORT_CLIENT_STORY_CALL_TYPES,
    CALL_REPORT_COLD_DEMO_CALL_TYPES,
    type CallReportCallTypeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import {
    CALL_AGREED_STEP_BLOCK,
    CALL_AGREED_STEP_RULE_VERSION,
} from '../contracts/call-agreed-step.contract';
import {
    CALL_CLIENT_STORY_BLOCK,
    CALL_CLIENT_STORY_CLASSIFY_BLOCK,
    CALL_CLIENT_STORY_RULE_VERSION,
} from '../contracts/call-client-story.contract';
import {
    CALL_COLD_DEMO_BLOCK,
    CALL_COLD_DEMO_RULE_VERSION,
} from '../contracts/call-cold-demo.contract';
import {
    CALL_CHECKLIST_LOST_BLOCK,
    CALL_CHECKLIST_LOST_RULE_VERSION,
} from '../contracts/call-checklist-connection-lost.contract';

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
    // Холодный звонок — цель показ: блок у холодного и звонка под
    // презентацию; определение типа звонка правило не трогает (блока
    // классификатора нет).
    cold_demo: {
        version: CALL_COLD_DEMO_RULE_VERSION,
        callTypes: CALL_REPORT_COLD_DEMO_CALL_TYPES,
        block: CALL_COLD_DEMO_BLOCK,
        classifyBlock: '',
    },
    // Чек-листы при обрыве связи: блок у звонков с чек-листами «Хвост» и
    // 5К (их типы с правилом холодного звонка не пересекаются — блоки в
    // одном задании не встречаются); классификатора правило не трогает.
    connection_lost: {
        version: CALL_CHECKLIST_LOST_RULE_VERSION,
        callTypes: CALL_REPORT_CHECKLIST_LOST_CALL_TYPES,
        block: CALL_CHECKLIST_LOST_BLOCK,
        classifyBlock: '',
    },
    // Итоги разговора — только обоюдная договорённость и предложение
    // купить: блок у типов воронки продажи (холодный, заявка с сайта,
    // звонок под презентацию, презентация, доработка, решение); оплата,
    // приглашение, «другое» — без блока. С правилами холодного звонка и обрыва связи типы
    // пересекаются — в задании оба блока, в порядке перечня.
    // Классификатора правило не трогает.
    agreed_step: {
        version: CALL_AGREED_STEP_RULE_VERSION,
        callTypes: CALL_REPORT_AGREED_STEP_CALL_TYPES,
        block: CALL_AGREED_STEP_BLOCK,
        classifyBlock: '',
    },
    // Контекст работы с клиентом: блок у всех типов, кроме нерелевантного
    // (с прочими правилами — последним, порядок перечня), и блок
    // классификатора — за ним в инструкции идут факты паспорта
    // (renderClientStoryClassifyFacts). Сведения в паспорт собирает
    // services/client-story только при включённом правиле.
    client_story: {
        version: CALL_CLIENT_STORY_RULE_VERSION,
        callTypes: CALL_REPORT_CLIENT_STORY_CALL_TYPES,
        block: CALL_CLIENT_STORY_BLOCK,
        classifyBlock: CALL_CLIENT_STORY_CLASSIFY_BLOCK,
    },
};
