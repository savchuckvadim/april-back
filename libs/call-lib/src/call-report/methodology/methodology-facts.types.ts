import type {
    MethodologyCondition,
    MethodologyConditionOp,
} from './methodology.types';

/**
 * Пункт методики против фактов того же разбора (07.12.2026, звонок 5813):
 * «Следующий шаг: показ системы, с часу до двух», а модельный пункт
 * «Назначил демонстрацию на день и время» — «пропущен», и блок цели
 * писал «Цель не достигнута». Пункт, который спорит с фактами разбора, —
 * «спорно» с причиной `facts_conflict` (вердикт неизвестен). Включается
 * только полем `facts` пункта: методика без него считается как раньше.
 * Только типы и константы — расчёт в methodology-facts-conflict, проверка
 * конфига в methodology-facts.validator.
 */

/**
 * Факты следующего шага для условий: вид шага (код
 * CALL_REPORT_NEXT_STEP_KINDS или null) и «у шага есть дата или время».
 * Входят в METHODOLOGY_FACT_FIELDS.
 */
export const METHODOLOGY_NEXT_STEP_EXTRA_FACT_FIELDS = [
    'nextStepKind',
    'nextStepHasWhen',
] as const;

/**
 * Списки условий `facts` пункта: confirm — по фактам пункт выполнен (спор
 * с «пропущен»; у «выполнен» снимает спор «цитата не доказывает пункт»),
 * deny — по фактам пункт не выполнен (спор с «выполнен»).
 */
export const CHECKPOINT_FACTS_LISTS = ['confirm', 'deny'] as const;
export type CheckpointFactsList = (typeof CHECKPOINT_FACTS_LISTS)[number];

/** Условий в каждом списке `facts` — от 1 до 5. */
export const CHECKPOINT_FACTS_CONDITIONS_MAX = 5;

/**
 * Операции, недопустимые в `facts`: условия только по фактам разбора —
 * без статусов других пунктов и без норм типа звонка.
 */
export const CHECKPOINT_FACTS_FORBIDDEN_OPS = [
    'checkpoint_missed',
    'checkpoint_done',
    'above_norm',
    'within_norm',
] as const satisfies readonly MethodologyConditionOp[];

/** Условия пункта по фактам разбора; условия внутри списка — И. */
export type MethodologyCheckpointFacts = Partial<
    Record<CheckpointFactsList, MethodologyCondition[]>
>;

/** Поле пункта: условия по фактам; только у модельной проверки. */
export interface MethodologyCheckpointFactsField {
    /**
     * Сверка вердикта модели с фактами разбора: confirm при «пропущен» или
     * deny при «выполнен» — все условия известны и выполнены — пункт
     * «спорно» (facts_conflict). Выполненные confirm у «выполнен», спорного
     * только по quote_not_proving, снимают спор. Не задано — сверки нет.
     */
    facts?: MethodologyCheckpointFacts;
}
