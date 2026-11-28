/**
 * Факты качества по звонкам менеджера для сигналов «Внимания» этапа 2
 * (решение владельца 19.10.2026, план ai/tasks/2026-10-19-ai-focus-plan.md):
 * по звонкам-презентациям — средние разделов «Выявление потребностей» и
 * «Презентация под потребности»; по доработке (refine / decision) — доля
 * возражений без отработки, доля следующих шагов без даты, средние
 * «Работа с возражениями» и «Закрытие разговора»; по всем звонкам — список
 * с общей оценкой не выше порога. Пороги — слой портала (реестр), они же
 * едут в строку обзора, чтобы правила читали кэш теми же числами.
 *
 * Шкала средних и оценок — 1–10 (score lite-строки 0–100 делится на 10).
 * Чистые функции над lite-строками слоя качества.
 *
 * Переехал из apps/kpi-report-sales (assembler/call-quality-facts.assembler.ts,
 * 17.11.2026): те же факты нужны итогам периода по менеджерам в
 * event-sales; старый путь — реэкспорт.
 */
import type { AnalyticsLiteSection } from '@lib/call-lib/call-report-analytics/types/analytics-lite.types';
import type {
    AttentionPresentationSpirals,
    AttentionProgressCall,
    AttentionProgressFacts,
} from './attention.methodology.types';
import {
    ATTENTION_FOLLOWUP_SECTIONS,
    ATTENTION_PRESENTATION_SECTIONS,
    isFollowupCallType,
    isPresentationCallType,
} from './attention.sections.util';
import type {
    AttentionLowScoreCall,
    AttentionSectionMean,
} from './attention.types';
import { bucketOfCallType } from './buckets';
import type { DatedLiteRow } from './dated-lite-row';
import { isNextStepUnknown } from './next-step-known';
import type {
    AttentionThresholds,
    ManagerFollowupFacts,
    ManagerPresentationFacts,
    ManagerQualityFacts,
} from './quality-facts.types';
import { nonEmptyText } from './sections.util';

const round1 = (value: number): number => Math.round(value * 10) / 10;

/** Оценённые разделы строки из заданного набора кодов (relevance > 0). */
const scoredSections = (
    row: DatedLiteRow,
    codes: readonly string[],
): (AnalyticsLiteSection & { score: number })[] =>
    row.sections.filter(
        (section): section is AnalyticsLiteSection & { score: number } =>
            codes.includes(section.section) &&
            section.relevance > 0 &&
            section.score !== null,
    );

/** Средние разделов по звонкам: только разделы, оценённые хотя бы раз. */
export function sectionMeansOf(
    rows: readonly DatedLiteRow[],
    codes: readonly string[],
): AttentionSectionMean[] {
    return codes.flatMap(code => {
        const scores = rows.flatMap(row =>
            scoredSections(row, [code]).map(section => section.score),
        );
        if (scores.length === 0) return [];
        const mean =
            scores.reduce((acc, score) => acc + score, 0) / scores.length;
        return [{ section: code, mean: round1(mean), n: scores.length }];
    });
}

/** Есть ли у звонка раздел из набора с оценкой не выше порога. */
const hasWeakSection = (
    row: DatedLiteRow,
    codes: readonly string[],
    max: number,
): boolean => scoredSections(row, codes).some(section => section.score <= max);

/**
 * Следующий шаг назначен, а даты нет. Оборванный связью разговор без даты —
 * «неизвестно» (next-step-known): сюда не входит.
 */
const isNextStepWithoutDate = (row: DatedLiteRow): boolean =>
    row.nextStep?.set === true &&
    nonEmptyText(row.nextStep.date) === null &&
    !isNextStepUnknown(row);

const sortedIds = (rows: readonly DatedLiteRow[]): string[] =>
    rows.map(row => row.transcriptionId).sort();

function presentationFactsOf(
    rows: readonly DatedLiteRow[],
    thresholds: AttentionThresholds,
): ManagerPresentationFacts {
    const presentations = rows.filter(row =>
        isPresentationCallType(row.callType),
    );
    const spirals = spiralsOf(presentations);
    return {
        n: presentations.length,
        sections: sectionMeansOf(
            presentations,
            ATTENTION_PRESENTATION_SECTIONS,
        ),
        weakCallIds: sortedIds(
            presentations.filter(row =>
                hasWeakSection(
                    row,
                    ATTENTION_PRESENTATION_SECTIONS,
                    thresholds.weakSectionScoreMax,
                ),
            ),
        ),
        ...(spirals ? { spirals } : {}),
    };
}

function followupFactsOf(
    rows: readonly DatedLiteRow[],
    thresholds: AttentionThresholds,
): ManagerFollowupFacts {
    const followups = rows.filter(row => isFollowupCallType(row.callType));
    const known = followups.flatMap(row =>
        row.objections.filter(objection => objection.handled !== null),
    );
    const withStep = followups.filter(
        row => row.nextStep?.set === true && !isNextStepUnknown(row),
    );
    return {
        n: followups.length,
        objectionsKnown: known.length,
        objectionsUnhandled: known.filter(
            objection => objection.handled === false,
        ).length,
        nextStepSet: withStep.length,
        nextStepNoDate: withStep.filter(isNextStepWithoutDate).length,
        sections: sectionMeansOf(followups, ATTENTION_FOLLOWUP_SECTIONS),
        weakCallIds: sortedIds(
            followups.filter(
                row =>
                    row.objections.some(
                        objection => objection.handled === false,
                    ) ||
                    isNextStepWithoutDate(row) ||
                    hasWeakSection(
                        row,
                        ATTENTION_FOLLOWUP_SECTIONS,
                        thresholds.weakSectionScoreMax,
                    ),
            ),
        ),
    };
}

/**
 * Звонки с общей оценкой (1–10) не выше порога, по id. Типы вне корзин
 * (приглашение на мероприятие, «прочее») в среднюю оценку не входят —
 * и в сигнал о низких оценках тоже.
 */
function lowScoreCallsOf(
    rows: readonly DatedLiteRow[],
    thresholds: AttentionThresholds,
): AttentionLowScoreCall[] {
    return rows
        .flatMap(row => {
            if (row.score === null) return [];
            if (bucketOfCallType(row.callType) === null) return [];
            const score = round1(row.score / 10);
            return score <= thresholds.lowScoreCallMax
                ? [
                      {
                          transcriptionId: row.transcriptionId,
                          callType: row.callType,
                          score,
                      },
                  ]
                : [];
        })
        .sort((a, b) => a.transcriptionId.localeCompare(b.transcriptionId));
}

/** Самый свежий звонок первым: норма спиралей — из последнего разбора. */
const byDateDesc = (a: DatedLiteRow, b: DatedLiteRow): number =>
    b.callStartedAt.getTime() - a.callStartedAt.getTime();

/** Полных витков и норма методики у звонка; спирали не считались — null. */
const spiralsOfRow = (
    row: DatedLiteRow,
): { full: number; minFull: number } | null => {
    const full = row.methodology?.spiralsFull;
    const minFull = row.methodology?.spiralsMinFull;
    return typeof full === 'number' && typeof minFull === 'number'
        ? { full, minFull }
        : null;
};

/**
 * Спирали презентаций (методика со спиралями, focus-v3.0): среднее полных
 * витков, норма методики из самого свежего разбора и презентации, где
 * витков меньше своей нормы. Разборов со спиралями нет — undefined.
 */
function spiralsOf(
    presentations: readonly DatedLiteRow[],
): AttentionPresentationSpirals | undefined {
    const counted = presentations.flatMap(row => {
        const spirals = spiralsOfRow(row);
        return spirals ? [{ row, ...spirals }] : [];
    });
    if (counted.length === 0) return undefined;
    const latest = [...counted].sort((a, b) => byDateDesc(a.row, b.row))[0];
    const meanFull =
        counted.reduce((acc, item) => acc + item.full, 0) / counted.length;
    return {
        n: counted.length,
        meanFull: round1(meanFull),
        minFull: latest.minFull,
        belowMinCallIds: sortedIds(
            counted
                .filter(item => item.full < item.minFull)
                .map(item => item.row),
        ),
    };
}

/**
 * Продвижение сделок (ядро focus-v3.0): звонки с продвижением не ниже
 * порога движения и среди них — с оценкой ниже порога качества («клиент
 * купил бы и без менеджера»), по id. Звонки без оценки не считаются.
 */
function progressFactsOf(
    rows: readonly DatedLiteRow[],
    thresholds: AttentionThresholds,
): AttentionProgressFacts {
    const moving = rows.flatMap(row => {
        const dealProgress = row.methodology?.dealProgress;
        if (row.score === null || typeof dealProgress !== 'number') return [];
        if (dealProgress < thresholds.progressMovingMin) return [];
        return [{ row, score: round1(row.score / 10), dealProgress }];
    });
    const calls: AttentionProgressCall[] = moving
        .filter(item => item.score < thresholds.qualityScoreMin)
        .map(item => ({
            transcriptionId: item.row.transcriptionId,
            callType: item.row.callType,
            score: item.score,
            dealProgress: item.dealProgress,
        }))
        .sort((a, b) => a.transcriptionId.localeCompare(b.transcriptionId));
    return { n: moving.length, calls };
}

/** Факты качества менеджера по звонкам слоя качества (разбор есть, не короткий). */
export function assembleQualityFacts(
    rows: readonly DatedLiteRow[],
    thresholds: AttentionThresholds,
): ManagerQualityFacts {
    return {
        thresholds: { ...thresholds },
        presentation: presentationFactsOf(rows, thresholds),
        followup: followupFactsOf(rows, thresholds),
        lowScoreCalls: lowScoreCallsOf(rows, thresholds),
        progress: progressFactsOf(rows, thresholds),
    };
}

/** Пустые факты качества (менеджер без звонков в периоде). */
export const emptyQualityFacts = (
    thresholds: AttentionThresholds,
): ManagerQualityFacts => assembleQualityFacts([], thresholds);
