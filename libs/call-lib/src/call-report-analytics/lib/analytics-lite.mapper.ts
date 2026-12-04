import {
    asBoolean,
    asNumber,
    asRecord,
    asRecordArray,
    asString,
    asStringArray,
    asStringRecord,
} from './json-value.util';
import { mapLiteReport } from './analytics-lite-report.mapper';
import {
    CHECKPOINT_STATUSES,
    type CheckpointStatus,
} from '../../call-report/methodology/methodology.types';
import {
    AnalyticsCallLiteRow,
    AnalyticsLiteMethodology,
    AnalyticsLiteNextStep,
    AnalyticsLiteObjection,
    AnalyticsLitePoint,
    AnalyticsLiteRiskEvidence,
    AnalyticsLiteSection,
} from '../types/analytics-lite.types';

/** Часть лёгкой строки, извлекаемая из user_result разбора (agent-analysis). */
export type AnalyticsLiteAnalysisPart = Pick<
    AnalyticsCallLiteRow,
    | 'analysisPresent'
    | 'score'
    | 'nextStep'
    | 'riskFlags'
    | 'riskEvidence'
    | 'coachingPriority'
    | 'sections'
    | 'objections'
    | 'versions'
    | 'methodology'
    | 'report'
>;

/** Разбора нет: null и пустые списки (каждой строке — свои экземпляры). */
function noAnalysis(): AnalyticsLiteAnalysisPart {
    return {
        analysisPresent: false,
        score: null,
        nextStep: null,
        riskFlags: [],
        riskEvidence: [],
        coachingPriority: null,
        sections: [],
        objections: [],
        versions: null,
        methodology: undefined,
        report: undefined,
    };
}

/**
 * Проекция user_result глубокого разбора в поля лёгкой строки. Имена
 * полей — из AgentCallAnalysisDto (apps/event-sales, agent-gate); всё,
 * чего в разборе нет или что не того типа, → null / [] — без исключений.
 */
export function mapLiteAnalysis(
    analysis: Record<string, unknown> | null,
): AnalyticsLiteAnalysisPart {
    if (!analysis) return noAnalysis();
    return {
        analysisPresent: true,
        score: mapScore(analysis),
        nextStep: mapNextStep(analysis.nextStep),
        riskFlags: asStringArray(analysis.riskFlags),
        riskEvidence: mapRiskEvidence(analysis.riskEvidence),
        coachingPriority: asString(analysis.coachingPriority),
        sections: mapSections(analysis.sections),
        objections: mapObjections(analysis.objections),
        versions: asStringRecord(analysis.versions),
        methodology: mapMethodology(analysis),
        report: mapLiteReport(analysis),
    };
}

/**
 * Методика и продвижение (focus-v3.0): код и счётчики пунктов из
 * dto.methodology, продвижение из dto.dealProgress.score, срезы — число
 * ограничителей с applied=true. Старый разбор без этих полей — нули и null.
 */
export function mapMethodology(
    analysis: Record<string, unknown>,
): AnalyticsLiteMethodology {
    const outcome = asRecord(analysis.methodology);
    const progress = asRecord(analysis.dealProgress);
    const caps = asRecordArray(analysis.capsTriggered).filter(
        cap => asBoolean(cap.applied) === true,
    );
    return {
        code: outcome ? asString(outcome.code) : null,
        checkpointsDone: outcome ? asNumber(outcome.checkpointsDone) : null,
        checkpointsTotal: outcome ? asNumber(outcome.checkpointsTotal) : null,
        spiralsFull: outcome ? asNumber(outcome.spiralsFull) : null,
        spiralsMinFull: outcome ? asNumber(outcome.spiralsMinFull) : null,
        dealProgress: progress ? asNumber(progress.score) : null,
        capsApplied: caps.length,
        points: mapPoints(outcome),
    };
}

/**
 * Пункты методики со статусами (checkpoints разбора): только объекты с
 * непустым кодом и статусом из справочника; повтор кода — первое вхождение.
 * Пункт-ошибка несёт свой вид (список сверяет его с текущей методикой),
 * спорный пункт (проверка вердиктов) и неустойчивый (ответы модели
 * разошлись, 04.12.2026) — пометку `disputed`: вердикта нет, в фильтрах
 * пункт — «не проверялся». Нет методики или массива → [].
 */
function mapPoints(
    methodology: Record<string, unknown> | null,
): AnalyticsLitePoint[] {
    const seen = new Set<string>();
    const points: AnalyticsLitePoint[] = [];
    for (const item of asRecordArray(methodology?.checkpoints)) {
        const code = asString(item.code);
        const status = item.status;
        if (code === null || seen.has(code) || !isCheckpointStatus(status)) {
            continue;
        }
        seen.add(code);
        points.push({
            code,
            status,
            ...(item.kind === 'error' ? { kind: 'error' as const } : {}),
            ...(item.disputed === true || item.unstable === true
                ? { disputed: true as const }
                : {}),
        });
    }
    return points;
}

function isCheckpointStatus(value: unknown): value is CheckpointStatus {
    return (CHECKPOINT_STATUSES as readonly unknown[]).includes(value);
}

/**
 * Единая шкала 0–100: weightedScore разбора; у старых разборов без него —
 * итоговая score (1–10) × 10, чтобы ряд не смешивал шкалы.
 */
function mapScore(analysis: Record<string, unknown>): number | null {
    const weighted = asNumber(analysis.weightedScore);
    if (weighted !== null) return weighted;
    const score = asNumber(analysis.score);
    return score !== null ? score * 10 : null;
}

function mapNextStep(value: unknown): AnalyticsLiteNextStep | null {
    const record = asRecord(value);
    if (!record) return null;
    return {
        set: asBoolean(record.set) ?? false,
        date: asString(record.date),
        kind: asString(record.kind),
    };
}

/** Разделы без кода пропускаются; relevance не число → 0 (не применим). */
function mapSections(value: unknown): AnalyticsLiteSection[] {
    const sections: AnalyticsLiteSection[] = [];
    for (const item of asRecordArray(value)) {
        const section = asString(item.section);
        if (section === null) continue;
        sections.push({
            section,
            relevance: asNumber(item.relevance) ?? 0,
            score: asNumber(item.score),
            asWas: asString(item.asWas),
            alternatives: asStringArray(item.alternatives),
        });
    }
    return sections;
}

/** Доказательства без кода флага или без цитаты пропускаются. */
function mapRiskEvidence(value: unknown): AnalyticsLiteRiskEvidence[] {
    const evidence: AnalyticsLiteRiskEvidence[] = [];
    for (const item of asRecordArray(value)) {
        const flag = asString(item.flag);
        const quote = asString(item.quote);
        if (flag === null || quote === null) continue;
        evidence.push({
            flag,
            quote,
            speaker: asString(item.speaker),
            at: asNumber(item.startSec),
        });
    }
    return evidence;
}

function mapObjections(value: unknown): AnalyticsLiteObjection[] {
    return asRecordArray(value).map(item => ({
        category: asString(item.category),
        quote: asString(item.quote),
        handled: asBoolean(item.handled),
        outcome: asString(item.outcome),
        at: asNumber(item.startSec),
        reaction: asString(item.reaction),
        topic: asString(item.topic),
    }));
}
