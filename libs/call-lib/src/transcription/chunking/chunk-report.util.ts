/**
 * Подписи и итог распознавания кусками: имя файла куска, счёт по
 * распознавателям, строка журнала. Чистые функции.
 */
import { TAIL_RECOGNIZED_OUTCOMES, type TailCheck } from './chunk-tail.types';
import type { ChunkTailsSummary } from './chunked-transcription.types';

/** Кусок с распознавателем и границами в секундах записи. */
export interface ProviderChunk {
    provider: string;
    startSec: number;
    endSec: number;
}

/**
 * Имя файла куска: распознаватели (OpenAI-совместимые) определяют формат
 * по расширению, поэтому у куска всегда `.mp3`.
 */
export function chunkFileName(
    fileName: string,
    index: number,
    count: number,
    tail = false,
): string {
    const base = fileName.replace(/\.[^./\\]+$/, '') || 'call';
    const width = String(count).length;
    const part = `${base}.part${String(index + 1).padStart(width, '0')}of${count}`;
    return `${part}${tail ? '.tail' : ''}.mp3`;
}

/** Сколько кусков распознал каждый. */
export function countProviders(
    chunks: readonly ProviderChunk[],
): Record<string, number> {
    const counts: Record<string, number> = {};
    for (const chunk of chunks) {
        counts[chunk.provider] = (counts[chunk.provider] ?? 0) + 1;
    }
    return counts;
}

/** Сколько секунд записи (с нахлёстом) распознал каждый. */
export function providerSeconds(
    chunks: readonly ProviderChunk[],
): Record<string, number> {
    const seconds: Record<string, number> = {};
    for (const chunk of chunks) {
        const duration = Math.max(0, chunk.endSec - chunk.startSec);
        seconds[chunk.provider] =
            Math.round(((seconds[chunk.provider] ?? 0) + duration) * 1000) /
            1000;
    }
    return seconds;
}

/** Сводка по итогам проверки хвостов кусков звонка. */
export function summarizeTails(
    checks: readonly (TailCheck | undefined)[],
): ChunkTailsSummary {
    const summary: ChunkTailsSummary = {
        recovered: 0,
        failed: 0,
        uncoveredSec: 0,
    };
    for (const check of checks) {
        if (!check) continue;
        if (TAIL_RECOGNIZED_OUTCOMES.includes(check.outcome)) {
            summary.recovered += 1;
        }
        if (check.outcome === 'failed' || check.outcome === 'limit') {
            summary.failed += 1;
        }
        summary.uncoveredSec =
            Math.round((summary.uncoveredSec + check.uncoveredSec) * 100) / 100;
    }
    return summary;
}

/** Дораспознанные хвосты как куски распознавателей — для счёта секунд. */
export function tailProviderChunks(
    checks: readonly (TailCheck | undefined)[],
): ProviderChunk[] {
    const chunks: ProviderChunk[] = [];
    for (const check of checks) {
        if (
            check?.provider !== undefined &&
            check.fromSec !== undefined &&
            check.toSec !== undefined &&
            TAIL_RECOGNIZED_OUTCOMES.includes(check.outcome)
        ) {
            chunks.push({
                provider: check.provider,
                startSec: check.fromSec,
                endSec: check.toSec,
            });
        }
    }
    return chunks;
}

export interface ChunkSummaryInput {
    callKey: string;
    chunks: number;
    chunkSec: number;
    providers: Record<string, number>;
    elapsedMs: number;
    /** Куски, взятые готовыми из прошлого запуска. */
    reused: number;
    untimed: boolean;
    tails: ChunkTailsSummary;
}

/** «Звонок X: 12 кусков по 300 с, распознали: VibeCode 11, Yandex 1 за 95 с». */
export function chunkSummaryLine(input: ChunkSummaryInput): string {
    const providers = Object.entries(input.providers)
        .map(([provider, count]) => `${provider} ${count}`)
        .join(', ');
    const extras = [
        input.reused > 0 ? `готовых из прошлого запуска ${input.reused}` : '',
        input.untimed ? 'есть куски без таймкодов' : '',
        `дораспознано хвостов: ${input.tails.recovered}`,
        input.tails.failed > 0
            ? `хвостов не дораспознано: ${input.tails.failed}`
            : '',
        input.tails.uncoveredSec > 0
            ? `осталось без текста: ${Math.round(input.tails.uncoveredSec)} с`
            : '',
    ].filter(Boolean);
    return (
        `Звонок ${input.callKey}: ${input.chunks} кусков по ${input.chunkSec} с, ` +
        `распознали: ${providers} за ${Math.round(input.elapsedMs / 1000)} с` +
        (extras.length ? ` (${extras.join('; ')})` : '')
    );
}
