import type { CallReportCallTypeCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';

/**
 * Блок цели методики и группы пунктов (03.12.2026): разбор «от цели» —
 * достигнута ли цель звонка, один главный прокол и «за счёт чего». Модель
 * ничего нового не спрашивают: блок считает код по готовым статусам
 * пунктов. Только типы и константы — расчёт в methodology-goal.ts,
 * проверка конфига в methodology-goal.validator.ts.
 */

/** Предел формулировки «не сделано» у пункта-проверки, знаков. */
export const CHECKPOINT_FAIL_MAX_LENGTH = 140;
/** Предел названия группы пунктов для страницы, знаков. */
export const GROUP_TITLE_MAX_LENGTH = 60;
/** Предел заголовка блока цели, знаков. */
export const GOAL_TITLE_MAX_LENGTH = 80;
/** Предел названия уровня цели, знаков. */
export const GOAL_LEVEL_TITLE_MAX_LENGTH = 60;
/** Предел описания уровня словами клиента, знаков. */
export const GOAL_LEVEL_TEXT_MAX_LENGTH = 200;
/** Уровней у цели — от 1 до 3. */
export const GOAL_LEVELS_MAX = 3;
/** Пунктов-причин у критерия — от 1 до 12. */
export const GOAL_CAUSES_MAX = 12;

/** Текст прокола критерия без своей формулировки: «Не выполнено: » + название. */
export const GOAL_CRITERION_FAIL_PREFIX = 'Не выполнено: ';
/** Текст причины-проверки без своей формулировки: «Не сделано: » + название. */
export const GOAL_CAUSE_FAIL_PREFIX = 'Не сделано: ';

/** Уровень цели: достигнут, когда выполнены все его критерии. */
export interface MethodologyGoalLevel {
    /** Код уровня (шаблон кода группы): max, min. */
    code: string;
    /** Название уровня: «Цель-максимум». */
    title: string;
    /** Уровень словами клиента; необязательно. */
    text?: string;
    /**
     * Пункт уровня: правило — критерии — пункты его условий
     * checkpoint_done; модельный пункт — единственный критерий он сам.
     */
    checkpoint: string;
}

/** «За счёт чего»: пункты-причины невыполнения критерия. */
export interface MethodologyGoalCauses {
    /** Код пункта-критерия одного из уровней цели. */
    criterion: string;
    /** Пункты-причины от первопричины (самая ранняя — первой). */
    checkpoints: string[];
}

/** Цель звонков одного или нескольких типов. */
export interface MethodologyGoal {
    /** Типы звонков цели; у типа — не больше одной цели. */
    types: CallReportCallTypeCode[];
    /** Заголовок блока на странице: «Цель презентации». */
    title: string;
    /** Уровни от старшего к младшему. */
    levels: MethodologyGoalLevel[];
    /** Причины невыполнения критериев; необязательно. */
    causes?: MethodologyGoalCauses[];
}

/** Новые поля верхнего уровня конфига: названия групп и цели. */
export interface MethodologyGoalFields {
    /** Код группы пунктов → название для страницы. */
    groupTitles?: Record<string, string>;
    /** Цели по типам звонков. */
    goals?: MethodologyGoal[];
}

/** Новое поле пункта: формулировка «не сделано» (только у проверки). */
export interface MethodologyCheckpointFailField {
    /** «Не выяснил рабочие задачи клиента»; у пункта-ошибки запрещено. */
    fail?: string;
}

/** Критерий уровня в итоге: выполнен, нет или не определить (null). */
export interface MethodologyGoalCriterionOutcome {
    checkpoint: string;
    met: boolean | null;
}

/** Уровень цели в итоге разбора. */
export interface MethodologyGoalLevelOutcome {
    code: string;
    title: string;
    text?: string;
    /** true — достигнут; false — не достигнут; null — не определить. */
    achieved: boolean | null;
    criteria: MethodologyGoalCriterionOutcome[];
    /** Сколько критериев выполнено (met === true). */
    met: number;
    /** Сколько критериев всего. */
    total: number;
}

/** Сработавшая причина главного прокола. */
export interface MethodologyGoalCauseOutcome {
    checkpoint: string;
    text: string;
}

/** Главный прокол: невыполненный критерий целевого уровня. */
export interface MethodologyGoalFailure {
    /** Код уровня, к которому относится прокол. */
    level: string;
    /** Код пункта-критерия. */
    criterion: string;
    /** `fail` критерия; нет — «Не выполнено: » + название. */
    text: string;
    /** Сработавшие причины по порядку конфига, первая — первопричина. */
    causes: MethodologyGoalCauseOutcome[];
    /**
     * Ошибок менеджера по методике не найдено («обстоятельства клиента»):
     * причин не сработало и критерий — не собственная ошибка менеджера.
     */
    circumstances: boolean;
}

/** Блок цели в итоге методики. */
export interface MethodologyGoalOutcome {
    title: string;
    /** Код старшего достигнутого уровня; null — ни один или не определить. */
    achieved: string | null;
    levels: MethodologyGoalLevelOutcome[];
    mainFailure: MethodologyGoalFailure | null;
}
