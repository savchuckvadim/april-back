import type { TranscriptSegment, TranscriptSpeaker } from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import {
    SPEAKER_LABELS_CONTEXT_LINES,
    SPEAKER_LABELS_WINDOW_LINES,
} from './speaker-labels.const';
import {
    DEFAULT_SPEAKER_LABELS_LIMITS,
    SpeakerLabelsPassError,
    SpeakerLabelsRun,
    type SpeakerLabelsGateway,
    type SpeakerLabelsLimits,
} from './speaker-labels-run';
import {
    groupSpeakerLabelUnits,
    isLabelableUnit,
    unitLabelsToSegments,
    type SpeakerLabelUnit,
} from './speaker-labels-units.util';
import { buildSpeakerLabelWindows } from './speaker-labels-window.util';

/**
 * Проход модели «кто говорит» по всей расшифровке: сегменты склеиваются во
 * фразы, фразы длиннее предела модели не отдаются (остаются unknown),
 * остальные размечаются окнами по SPEAKER_LABELS_WINDOW_LINES строк — по
 * очереди, с подписанным хвостом предыдущего окна. Окон больше, чем запас
 * запросов, — проход не начинается. Первое неразмеченное окно останавливает
 * проход: следующие не запрашиваются, итог — неудача, сохранять нечего.
 *
 * Не бросает: итог — подписи сегментов либо причина неудачи; в обоих
 * случаях — полученные ответы модели с расходом.
 */

export interface SpeakerLabelsPassInput {
    domain: string;
    segments: readonly TranscriptSegment[];
    /** Названия наших организаций (настройка портала). */
    ownOrgNames: readonly string[];
    /** Модель глубокого разбора портала; не задана — модель шлюза по умолчанию. */
    model: string | undefined;
}

export type SpeakerLabelsPassResult =
    | {
          ok: true;
          /** Подпись на каждый сегмент по порядку. */
          labels: TranscriptSpeaker[];
          /** Фраз всего (после склейки пословной расшифровки). */
          units: number;
          /** Фраз без подписи: unknown в ответе или не отданы модели (слишком длинные). */
          unknownUnits: number;
          requests: number;
          completions: StructuredLlmResponse[];
      }
    | {
          ok: false;
          reason: string;
          requests: number;
          completions: StructuredLlmResponse[];
      };

export async function runSpeakerLabelsPass(
    gateway: SpeakerLabelsGateway,
    input: SpeakerLabelsPassInput,
    limits: SpeakerLabelsLimits = DEFAULT_SPEAKER_LABELS_LIMITS,
): Promise<SpeakerLabelsPassResult> {
    const units = groupSpeakerLabelUnits(input.segments);
    const lines = units.filter(isLabelableUnit);
    const windows = buildSpeakerLabelWindows(
        lines.length,
        SPEAKER_LABELS_WINDOW_LINES,
        SPEAKER_LABELS_CONTEXT_LINES,
    );
    if (windows.length > limits.maxRequests) {
        return {
            ok: false,
            reason: `фраз для разметки ${lines.length}: нужно ${windows.length} запросов, предел ${limits.maxRequests} — разметка пропущена`,
            requests: 0,
            completions: [],
        };
    }
    const run = new SpeakerLabelsRun(gateway, { ...input, lines }, limits);
    try {
        const lineLabels: TranscriptSpeaker[] = [];
        for (const window of windows) {
            lineLabels.push(...(await run.labelWindow(window, lineLabels)));
        }
        const byUnit = new Map<SpeakerLabelUnit, TranscriptSpeaker>(
            lines.map((unit, index) => [unit, lineLabels[index]]),
        );

        return {
            ok: true,
            labels: unitLabelsToSegments(input.segments.length, units, unit =>
                byUnit.get(unit),
            ),
            units: units.length,
            unknownUnits: units.filter(
                unit => (byUnit.get(unit) ?? 'unknown') === 'unknown',
            ).length,
            requests: run.requestsSent,
            completions: run.completions,
        };
    } catch (error) {
        return {
            ok: false,
            reason:
                error instanceof SpeakerLabelsPassError
                    ? error.message
                    : `сбой разметки: ${(error as Error).message}`,
            requests: run.requestsSent,
            completions: run.completions,
        };
    }
}
