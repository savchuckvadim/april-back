/**
 * Раскладка «от цели» на странице звонка (03.12.2026): группы пунктов в
 * порядке появления и блок цели с подписями и тонами. Цель посчитана при
 * разборе (итог методики); здесь — только подписи и привязка критериев и
 * причин к строкам пунктов: подсветка та же, что у строки пункта. Чистые
 * функции.
 */
import type {
    CheckpointTone,
    MethodologyGoalFailure,
    MethodologyGoalLevelOutcome,
    MethodologyGoalOutcome,
} from '@lib/call-lib/call-report/methodology';
import {
    CALL_PAGE_GOAL_CRITERION_FALLBACK_TITLE,
    CALL_PAGE_GOAL_LEVEL_STATUS_TITLES,
    CALL_PAGE_GOAL_STATUS_TITLES,
    callPageGoalAchievedTitle,
    type CallPageTone,
} from './call-page.const';
import type { CallPageMethodologyView } from './call-page.types';
import {
    isUnjudgedGoal,
    reachedGoalLevels,
    visibleGoalLevels,
} from './call-page-goal-levels.util';
import type {
    CallPageGoalCriterionDto,
    CallPageGoalDto,
    CallPageGoalFailureDto,
    CallPageGoalLevelDto,
    CallPageGroupDto,
} from './dto/call-page-goal.dto';
import type {
    CallPageCheckpointDto,
    CallPageMethodologyDto,
} from './dto/call-page-methodology.dto';

/** Строки пунктов по коду: название, цитата и подсветка. */
export type CallPageCheckpointRows = ReadonlyMap<string, CallPageCheckpointDto>;

/** Тон по «да / нет / не определить». */
const toneOf = (value: boolean | null): CheckpointTone => {
    if (value === null) return 'neutral';
    return value ? 'good' : 'bad';
};

function levelStatusTitle(achieved: boolean | null, unjudged: boolean): string {
    if (unjudged) return CALL_PAGE_GOAL_LEVEL_STATUS_TITLES.unjudged;
    if (achieved === null) return CALL_PAGE_GOAL_LEVEL_STATUS_TITLES.unknown;
    return achieved
        ? CALL_PAGE_GOAL_LEVEL_STATUS_TITLES.achieved
        : CALL_PAGE_GOAL_LEVEL_STATUS_TITLES.missed;
}

/**
 * Тон и итог цели: достигнут старший уровень — good, младший — warn; все
 * уровни, до которых разговор дошёл, не достигнуты — bad; разговор до цели
 * не дошёл (все критерии «неприменимо») — neutral «не оценивается»; иначе
 * (не все критерии удалось оценить) — neutral.
 */
function goalStatusOf(
    goal: MethodologyGoalOutcome,
    rows: CallPageCheckpointRows,
    unjudged: boolean,
): Pick<CallPageGoalDto, 'tone' | 'statusTitle'> {
    if (unjudged) {
        return {
            tone: 'neutral',
            statusTitle: CALL_PAGE_GOAL_STATUS_TITLES.unjudged,
        };
    }
    const index = goal.levels.findIndex(level =>
        goal.achieved === null
            ? level.achieved === true
            : level.code === goal.achieved,
    );
    if (index >= 0) {
        const tone: CallPageTone = index === 0 ? 'good' : 'warn';
        return {
            tone,
            statusTitle: callPageGoalAchievedTitle(goal.levels[index].title),
        };
    }
    const reached = reachedGoalLevels(goal, rows);
    if (reached.every(level => level.achieved === false)) {
        return {
            tone: 'bad',
            statusTitle: CALL_PAGE_GOAL_STATUS_TITLES.missed,
        };
    }
    return {
        tone: 'neutral',
        statusTitle: CALL_PAGE_GOAL_STATUS_TITLES.unknown,
    };
}

function levelOf(
    level: MethodologyGoalLevelOutcome,
    failure: MethodologyGoalFailure | null,
    rows: CallPageCheckpointRows,
    unjudged: boolean,
): CallPageGoalLevelDto {
    const criteria = level.criteria.map(
        (criterion): CallPageGoalCriterionDto => {
            const row = rows.get(criterion.checkpoint);
            return {
                // Пункта нет среди строк — общая подпись, код людям не показываем.
                title: row?.title ?? CALL_PAGE_GOAL_CRITERION_FALLBACK_TITLE,
                met: criterion.met,
                tone: toneOf(criterion.met),
                quote: row?.quote ?? null,
                highlightId: row?.highlightId ?? null,
                mainFailure:
                    failure !== null &&
                    failure.level === level.code &&
                    failure.criterion === criterion.checkpoint,
            };
        },
    );
    return {
        code: level.code,
        title: level.title,
        text: level.text ?? null,
        achieved: level.achieved,
        tone: toneOf(level.achieved),
        statusTitle: levelStatusTitle(level.achieved, unjudged),
        met: level.met,
        total: level.total,
        criteria,
    };
}

function failureOf(
    goal: MethodologyGoalOutcome,
    rows: CallPageCheckpointRows,
): CallPageGoalFailureDto | null {
    const failure = goal.mainFailure;
    const level = goal.levels.find(item => item.code === failure?.level);
    if (failure === null || level === undefined) return null;
    return {
        levelCode: level.code,
        levelTitle: level.title,
        text: failure.text,
        causes: failure.causes.map(cause => {
            const row = rows.get(cause.checkpoint);
            return {
                text: cause.text,
                quote: row?.quote ?? null,
                highlightId: row?.highlightId ?? null,
            };
        }),
        circumstances: failure.circumstances,
    };
}

/** Блок цели для страницы. */
export function presentCallPageGoal(
    goal: MethodologyGoalOutcome,
    rows: CallPageCheckpointRows,
): CallPageGoalDto {
    // Разговор до цели не дошёл: «не оценивается», а не «не определена».
    const unjudged = isUnjudgedGoal(goal, rows);
    return {
        title: goal.title,
        ...goalStatusOf(goal, rows, unjudged),
        // Младший уровень, где все критерии «неприменимо», не показывается.
        levels: visibleGoalLevels(goal, rows).map(level =>
            levelOf(level, goal.mainFailure, rows, unjudged),
        ),
        mainFailure: failureOf(goal, rows),
    };
}

/**
 * Группы в порядке первого появления пунктов; null — групп нет или ни у
 * одной группы пунктов звонка нет названия (список пунктов остаётся плоским).
 */
export function presentCallPageGroups(
    checkpoints: readonly CallPageCheckpointDto[],
    titles: Readonly<Record<string, string>>,
): CallPageGroupDto[] | null {
    const codes = [
        ...new Set(
            checkpoints
                .map(checkpoint => checkpoint.group)
                .filter((group): group is string => group !== undefined),
        ),
    ];
    // Только свои ключи: код группы «constructor» не должен найти метод.
    const own = new Map(Object.entries(titles));
    const groups = codes.map(code => ({ code, title: own.get(code) ?? null }));
    return groups.some(group => group.title !== null) ? groups : null;
}

/** Группы и цель методики — только те, что есть. */
export function presentCallPageLayout(
    methodology: CallPageMethodologyView,
    checkpoints: readonly CallPageCheckpointDto[],
    rows: CallPageCheckpointRows,
): Pick<CallPageMethodologyDto, 'groups' | 'goal'> {
    const groups = presentCallPageGroups(checkpoints, methodology.groupTitles);
    return {
        ...(groups !== null ? { groups } : {}),
        ...(methodology.goal !== null
            ? { goal: presentCallPageGoal(methodology.goal, rows) }
            : {}),
    };
}
