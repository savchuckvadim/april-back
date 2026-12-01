import {
    hasSpeakerLabels,
    type TranscriptSegment,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';

/**
 * Строка расшифровки для путей разбора: какие подписи говорящих видит модель
 * в этом прогоне. Чистые функции и типы: без DI, Bitrix и Prisma.
 */

/**
 * Режим подписей для одного прогона:
 * - `persist` — разметить, если подписей нет, и сохранить их в строку
 *   (штатный разбор, переразбор, догон);
 * - `memory` — разметить только на этот прогон, ничего не записывая
 *   (проверки из админки); сохранённые подписи берутся как есть;
 * - `stored` — без модели: сохранённые подписи как есть, нет — без подписей;
 * - `none` — без подписей вовсе (прогон опирается на прежние проходы по
 *   тексту без подписей).
 * Настройка портала выключена — в любом режиме без подписей, даже если они
 * сохранены (сохранённые не удаляются).
 */
export type SpeakerLabelsMode = 'persist' | 'memory' | 'stored' | 'none';

/** Строка, как её увидит модель, и ответы модели разметки с расходом. */
export interface PreparedTranscriptRow {
    row: TranscriptionPipelineView;
    completions: StructuredLlmResponse[];
}

/** Подготовка строки по режиму — как её видят пути разбора. */
export interface SpeakerLabeller {
    prepareRow(
        row: TranscriptionPipelineView,
        domain: string,
        mode: SpeakerLabelsMode,
    ): Promise<PreparedTranscriptRow>;
}

/** Сегменты без подписей говорящих (все unknown); подписей нет — тот же массив. */
export function segmentsWithoutSpeakers(
    segments: TranscriptSegment[],
): TranscriptSegment[] {
    return hasSpeakerLabels(segments)
        ? segments.map(segment =>
              segment.speaker === 'unknown'
                  ? segment
                  : { ...segment, speaker: 'unknown' },
          )
        : segments;
}

/**
 * Строка без подписей говорящих (для рендера модели). Подписей нет — та же
 * строка (тот же объект): с выключенной разметкой всё как раньше.
 */
export function withoutSpeakerLabels(
    row: TranscriptionPipelineView,
): TranscriptionPipelineView {
    if (!row.segments || !hasSpeakerLabels(row.segments)) return row;

    return { ...row, segments: segmentsWithoutSpeakers(row.segments) };
}

/**
 * Строка по режиму для путей, где разметка может быть не подключена (тесты,
 * сборки без сервиса): разметки нет или у строки нет домена — строка как
 * есть, без ответов модели.
 */
export function preparedRowOf(
    labeller: SpeakerLabeller | undefined,
    row: TranscriptionPipelineView,
    mode: SpeakerLabelsMode,
    domain: string | null = row.domain,
): Promise<PreparedTranscriptRow> {
    return labeller && domain
        ? labeller.prepareRow(row, domain, mode)
        : Promise.resolve({ row, completions: [] });
}
