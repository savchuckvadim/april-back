import { CALL_REPORT_CHECKLIST_LOST_CALL_TYPES } from '@lib/call-lib';
import {
    CALL_REPORT_AGREED_STEP_CALL_TYPES,
    CALL_REPORT_CLIENT_STORY_CALL_TYPES,
    CALL_REPORT_COLD_DEMO_CALL_TYPES,
    CALL_REPORT_COLD_SINGLE_CALL_TYPES,
    CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES,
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
    CALL_COLD_SINGLE_CLASSIFY_BLOCK,
    CALL_COLD_SINGLE_PROFILE_FOCUS,
    CALL_COLD_SINGLE_PROFILE_TITLE,
    CALL_COLD_SINGLE_RULE_VERSION,
} from '../contracts/call-cold-single.contract';
import {
    CALL_CHECKLIST_LOST_BLOCK,
    CALL_CHECKLIST_LOST_RULE_VERSION,
} from '../contracts/call-checklist-connection-lost.contract';
import {
    CALL_NO_QUESTION_NORM_BLOCK,
    CALL_NO_QUESTION_NORM_RULE_VERSION,
} from '../contracts/call-no-question-norm.contract';

/**
 * Поля профиля типа звонка (реестр типов), которые правило вправе
 * поправить в задании: название этапа, «главное на этапе» и норма числа
 * вопросов менеджера (null — не нормируется).
 */
export interface AnalysisRuleProfile {
    title: string;
    focus: string;
    questionsNorm: { min: number; max: number } | null;
}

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
    /**
     * Типы звонков, задание разбора которых правило меняет: блок и поправка
     * профиля типа — только у них, и только их разбор несёт метку правила.
     */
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
    /**
     * Поправка профиля типа звонка в задании разбора и в пакете внешнего
     * агента — у тех же типов, что и блок. Не задана — профиль правило не
     * трогает.
     */
    profile?: Partial<AnalysisRuleProfile>;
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
    // Один холодный звонок: типа «Звонок (цель — презентация)» на портале
    // нет — классификатору об этом говорит блок, а код заменяет итоговый
    // тип call на cold (coldSingleCallTypeOf). В задании разбора блока нет:
    // у холодного свои название этапа и «главное на этапе» в профиле типа.
    cold_single: {
        version: CALL_COLD_SINGLE_RULE_VERSION,
        callTypes: CALL_REPORT_COLD_SINGLE_CALL_TYPES,
        block: '',
        classifyBlock: CALL_COLD_SINGLE_CLASSIFY_BLOCK,
        profile: {
            title: CALL_COLD_SINGLE_PROFILE_TITLE,
            focus: CALL_COLD_SINGLE_PROFILE_FOCUS,
        },
    },
    // Нормы числа вопросов нет: у типов, где она была задана (типы воронки
    // продажи и приглашение на мероприятие), в профиле «не нормируется» и
    // блок о том, что оценивать вместо числа. Классификатора правило не
    // трогает.
    no_question_norm: {
        version: CALL_NO_QUESTION_NORM_RULE_VERSION,
        callTypes: CALL_REPORT_NO_QUESTION_NORM_CALL_TYPES,
        block: CALL_NO_QUESTION_NORM_BLOCK,
        classifyBlock: '',
        profile: { questionsNorm: null },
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
