import {
    AGENT_ANALYSIS_TYPE,
    pickActiveAnalysis,
    type AiEntityDto,
} from '@lib/call-lib';

/**
 * Какой прежний разбор главной записи заменяется разбором разговора. Чистые
 * функции: без DI, Bitrix и Prisma.
 */

/** Заменяемый разбор и нужна ли замена, даже если состав разговора тот же. */
export interface ReplacedAnalysis {
    old: AiEntityDto;
    /**
     * Запись только что перестала быть ранней: действующего разбора у неё нет,
     * её прежний разбор снят. Новый разбор пишется заменой в любом случае, иначе
     * приём счёл бы снятый разбор уже записанным и ничего бы не записал.
     */
    always: boolean;
}

/** Запись разбора с наибольшим номером среди всех (в том числе снятых); нет — null. */
function latestAnalysisOf(records: readonly AiEntityDto[]): AiEntityDto | null {
    let latest: AiEntityDto | null = null;
    for (const record of records) {
        if (
            record.type === AGENT_ANALYSIS_TYPE &&
            (latest === null || Number(record.id) > Number(latest.id))
        ) {
            latest = record;
        }
    }

    return latest;
}

/**
 * Прежний разбор, который заменяется: действующий; у записи, только что
 * переставшей быть ранней (`released`), — её последний снятый разбор. Нечего
 * заменять — null (обычный приём).
 */
export function replacedAnalysisOf(
    records: readonly AiEntityDto[],
    released: boolean,
): ReplacedAnalysis | null {
    const active = pickActiveAnalysis(records);
    if (active !== null) return { old: active, always: false };
    const latest = released ? latestAnalysisOf(records) : null;

    return latest === null ? null : { old: latest, always: true };
}
