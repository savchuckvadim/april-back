import type { TranscriptSegment, TranscriptSpeaker } from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';
import type { SpeakerLabelsHint } from '../contracts/call-speaker-labels-hint.contract';
import {
    SPEAKER_LABELS_CONTEXT_LINES,
    SPEAKER_LABELS_WINDOW_LINES,
} from './speaker-labels.const';
import { speakerLabelsHintWithin } from './speaker-labels-hint-deadline';
import {
    DEFAULT_SPEAKER_LABELS_BUDGET,
    NO_SPEAKER_LABELS_LIMITS,
    speakerLabelsLimitsFor,
    type SpeakerLabelsBudget,
    type SpeakerLabelsLimits,
} from './speaker-labels-limits.util';
import {
    SpeakerLabelsPassError,
    SpeakerLabelsRun,
    type SpeakerLabelsGateway,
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
 * очереди, с подписанным хвостом предыдущего окна. Срок прохода и запас
 * запросов — по числу окон (speakerLabelsLimitsFor); окон больше
 * SPEAKER_LABELS_MAX_WINDOWS — проход не начинается. Первое неразмеченное
 * окно останавливает проход: следующие не запрашиваются, итог — неудача,
 * сохранять нечего.
 *
 * Подсказка «кто в разговоре» запрашивается у `hintOf` один раз и только
 * когда проход действительно идёт к модели (окна есть и их не больше
 * предела), и ждётся не дольше SPEAKER_LABELS_HINT_DEADLINE_MS; её нет,
 * поставщик упал или не успел — задание без подсказки.
 *
 * Не бросает: итог — подписи сегментов либо причина неудачи; в обоих
 * случаях — полученные ответы модели с расходом, число окон и данные
 * проходу срок и запас запросов (для журнала).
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

/** Что потрачено и что было дано — у удачи и у неудачи. */
export interface SpeakerLabelsPassSpend {
    /** Запросов к модели, включая повторы. */
    requests: number;
    /** Окон разметки по SPEAKER_LABELS_WINDOW_LINES фраз. */
    windows: number;
    /** Данные проходу срок и запас запросов (окон больше предела — нули). */
    limits: SpeakerLabelsLimits;
    /** Ответы модели с расходом — все полученные, в том числе отвергнутые. */
    completions: StructuredLlmResponse[];
}

export type SpeakerLabelsPassResult = SpeakerLabelsPassSpend &
    (
        | {
              ok: true;
              /** Подпись на каждый сегмент по порядку. */
              labels: TranscriptSpeaker[];
              /** Фраз всего (после склейки пословной расшифровки). */
              units: number;
              /** Фраз без подписи: unknown в ответе или не отданы модели (слишком длинные). */
              unknownUnits: number;
          }
        | { ok: false; reason: string }
    );

export async function runSpeakerLabelsPass(
    gateway: SpeakerLabelsGateway,
    input: SpeakerLabelsPassInput,
    budget: SpeakerLabelsBudget = DEFAULT_SPEAKER_LABELS_BUDGET,
): Promise<SpeakerLabelsPassResult> {
    const units = groupSpeakerLabelUnits(input.segments);
    const lines = units.filter(isLabelableUnit);
    const windows = buildSpeakerLabelWindows(
        lines.length,
        SPEAKER_LABELS_WINDOW_LINES,
        SPEAKER_LABELS_CONTEXT_LINES,
    );
    if (windows.length > budget.maxWindows) {
        return {
            ok: false,
            reason: `фраз для разметки ${lines.length}: окон ${windows.length}, предел ${budget.maxWindows} — разметка пропущена`,
            requests: 0,
            windows: windows.length,
            limits: NO_SPEAKER_LABELS_LIMITS,
            completions: [],
        };
    }
    const limits = speakerLabelsLimitsFor(windows.length, budget);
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
    const spent = (): SpeakerLabelsPassSpend => ({
        requests: run.requestsSent,
        windows: windows.length,
        limits,
        completions: run.completions,
    });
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
            ...spent(),
        };
    } catch (error) {
        return {
            ok: false,
            reason:
                error instanceof SpeakerLabelsPassError
                    ? error.message
                    : `сбой разметки: ${(error as Error).message}`,
            ...spent(),
        };
    }
}
