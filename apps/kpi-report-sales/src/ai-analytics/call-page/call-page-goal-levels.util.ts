/**
 * Показ уровней цели на странице звонка (07.12.2026) — только показ,
 * сохранённый итог разбора (`goal.levels`) не меняется. Чистые функции.
 *
 * 1. Младший уровень, у которого ВСЕ критерии — пункты со статусом
 *    «неприменимо» (именно статус: не спорный, не неустойчивый вердикт и не
 *    пункт без строки), в блок цели не выводится: у холодного звонка, где до
 *    цены не дошли, уровень «обсуждение КП без показа» висел пустой строкой
 *    «не определить». Старший (первый) уровень выводится всегда.
 * 2. Пункт-правило уровня цели («Цель-максимум: …») повторяет блок цели; в
 *    списке пунктов страницы с блоком цели он остаётся, только когда
 *    выполнен (даёт бейдж «… достигнута»).
 */
import type {
    MethodologyGoalLevelOutcome,
    MethodologyGoalOutcome,
} from '@lib/call-lib/call-report/methodology';
import type { CallPageCheckpointDto } from './dto/call-page-methodology.dto';

/** Строки пунктов по коду (те же, что у блока цели). */
type CheckpointRows = ReadonlyMap<string, CallPageCheckpointDto>;

/** Пункт точно «неприменимо»: статус, а не «не знаем». */
const isNotApplicable = (row: CallPageCheckpointDto | undefined): boolean =>
    row !== undefined &&
    row.status === 'not_applicable' &&
    !row.disputed &&
    !row.unstable;

/** Уровень пустой: критерии есть, и все — «неприменимо». */
function isEmptyLevel(
    level: MethodologyGoalLevelOutcome,
    rows: CheckpointRows,
): boolean {
    return (
        level.criteria.length > 0 &&
        level.criteria.every(criterion =>
            isNotApplicable(rows.get(criterion.checkpoint)),
        )
    );
}

/** До уровня разговор не дошёл: итога нет и все критерии — «неприменимо». */
const isUnreachedLevel = (
    level: MethodologyGoalLevelOutcome,
    rows: CheckpointRows,
): boolean => level.achieved === null && isEmptyLevel(level, rows);

/**
 * Цель не оценивается (08.12.2026): ни один уровень не достигнут и не
 * провален, а у каждого уровня все критерии — «неприменимо». Так выглядит
 * звонок, где до нужного человека не дозвонились или связь оборвалась в
 * начале: разговор до цели не дошёл. Спорный или неустойчивый критерий —
 * не этот случай: там цель «не определена».
 */
export function isUnjudgedGoal(
    goal: MethodologyGoalOutcome,
    rows: CheckpointRows,
): boolean {
    return (
        goal.levels.length > 0 &&
        goal.levels.every(level => isUnreachedLevel(level, rows))
    );
}

/**
 * Уровни, по которым считается итог цели: все, кроме тех, до которых
 * разговор не дошёл (08.12.2026). У холодного звонка без названной цены
 * уровень «обсуждение КП без показа» пуст и в блок не выводится — итог
 * цели он не размывает: показ не назначен — «Цель не достигнута», а не
 * «не определена».
 */
export function reachedGoalLevels(
    goal: MethodologyGoalOutcome,
    rows: CheckpointRows,
): MethodologyGoalLevelOutcome[] {
    return goal.levels.filter(level => !isUnreachedLevel(level, rows));
}

/**
 * Уровни для блока цели: старший всегда; младшие — кроме пустых и кроме
 * тех, что ниже достигнутого уровня (07.12.2026: показ назначен, а ниже
 * красным «Допустимый исход — не достигнута» — читатель видит прокол там,
 * где цель выполнена).
 */
export function visibleGoalLevels(
    goal: MethodologyGoalOutcome,
    rows: CheckpointRows,
): MethodologyGoalLevelOutcome[] {
    const reached = goal.levels.findIndex(level => level.achieved === true);
    return goal.levels.filter(
        (level, index) =>
            index === 0 ||
            ((reached === -1 || index <= reached) &&
                !isEmptyLevel(level, rows)),
    );
}

/** Разделитель названия уровня и формулировки в названии пункта-уровня. */
const LEVEL_TITLE_SEPARATOR = ':';

/**
 * Пункт-уровень цели: пункт без группы, названный «<уровень>: …». Итог
 * разбора не хранит, какой пункт назначен уровню, поэтому пункт узнаётся
 * по названию — так названы пункты-уровни методики.
 */
function isGoalLevelCheckpoint(
    checkpoint: CallPageCheckpointDto,
    goal: MethodologyGoalOutcome,
): boolean {
    return (
        checkpoint.group === undefined &&
        goal.levels.some(level =>
            checkpoint.title.startsWith(
                `${level.title}${LEVEL_TITLE_SEPARATOR}`,
            ),
        )
    );
}

/**
 * Пункты для списка страницы: блока цели нет — все как есть; есть — без
 * невыполненных и неприменимых пунктов-уровней цели.
 */
export function withoutGoalLevelRepeats(
    checkpoints: readonly CallPageCheckpointDto[],
    goal: MethodologyGoalOutcome | null,
): CallPageCheckpointDto[] {
    if (goal === null) return [...checkpoints];
    return checkpoints.filter(
        checkpoint =>
            checkpoint.status === 'done' ||
            !isGoalLevelCheckpoint(checkpoint, goal),
    );
}
