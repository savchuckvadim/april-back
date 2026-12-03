import type { TranscriptSegment, TranscriptSpeaker } from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import type { SpeakerLabelsHint } from '../contracts/call-speaker-labels-hint.contract';
import {
    SPEAKER_LABELS_CONTEXT_LINES,
    SPEAKER_LABELS_WINDOW_LINES,
} from './speaker-labels.const';
import { speakerLabelsHintWithin } from './speaker-labels-hint-deadline';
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
 * Подсказка «кто в разговоре» запрашивается у `hintOf` один раз и только
 * когда проход действительно идёт к модели (есть окна и запас запросов), и
 * ждётся не дольше SPEAKER_LABELS_HINT_DEADLINE_MS; её нет, поставщик упал
 * или не успел — задание без подсказки.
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
    /** Поставщик подсказки «кто в разговоре»; нет — задание без подсказки. */
    hintOf?: () => Promise<SpeakerLabelsHint | null>;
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
    const hint =
        windows.length > 0 && input.hintOf
            ? await speakerLabelsHintWithin(input.hintOf, input.domain)
            : null;
    const run = new SpeakerLabelsRun(
        gateway,
        {
            domain: input.domain,
            model: input.model,
            ownOrgNames: input.ownOrgNames,
            lines,
            hint,
        },
        limits,
    );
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
