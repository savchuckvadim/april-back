import {
    formatTimecode,
    TRANSCRIPT_SPEAKERS,
    type TranscriptSpeaker,
} from '@lib/call-lib';
import { isOneOf, isRecord } from '../long-call/long-call-parse.util';
import { SPEAKER_LABEL_LINE_MAX_CHARS } from '../speaker-labels/speaker-labels.const';
import type { SpeakerLabelWindow } from '../speaker-labels/speaker-labels-window.util';
import { normalizeOwnOrgNames } from './own-org-names.contract';

/**
 * Контракт задания «кто говорит» (разметка говорящих перед разбором):
 * распознавание не подписывает реплики, и проходы разбора угадывали стороны
 * сами — вопрос менеджера уходил в «неотвеченный вопрос клиента» (прод
 * 01.12.2026). Модель получает фразы окна по номерам и возвращает по
 * подписи на каждый номер: manager, client или unknown. Хвост предыдущего
 * окна приходит уже с подписями — стороны держатся последовательно.
 *
 * Чистые константы и функции без DI.
 */

/** Имя роли (схемы) вызова — оно же в журнале шлюза. */
export const CALL_SPEAKER_LABELS_SCHEMA_NAME = 'call_speaker_labels';

/** Строгая схема ответа: подпись на каждую размечаемую строку. */
export const CALL_SPEAKER_LABELS_SCHEMA = {
    type: 'object',
    properties: {
        labels: {
            type: 'array',
            items: {
                type: 'object',
                properties: {
                    i: { type: 'integer', minimum: 0 },
                    s: { type: 'string', enum: [...TRANSCRIPT_SPEAKERS] },
                },
                required: ['i', 's'],
                additionalProperties: false,
            },
        },
    },
    required: ['labels'],
    additionalProperties: false,
} as const;

/** Задание (system); вход (user) — buildSpeakerLabelsUserContent. */
export const CALL_SPEAKER_LABELS_PROMPT = `Ты размечаешь расшифровку телефонного звонка отдела продаж: для каждой строки
определи, кто её говорит.

Стороны разговора:
- manager — менеджер: сотрудник компании-продавца. Он звонит, представляет
  свою компанию, предлагает и показывает продукт, расспрашивает о задачах и о
  покупке, называет цену, договаривается о следующем шаге.
- client — клиент: любой человек на другой стороне, в том числе секретарь,
  коллега клиента и тот, кто взял трубку вместо него.
- unknown — сторону нельзя определить уверенно, в одной строке явно говорят
  обе стороны, или говорит не человек (автоответчик, гудки, голосовое меню).

Строка входа: «номер | [мм:сс] | текст». Определяй сторону по смыслу реплики
и по ходу разговора: вопрос — ответ, предложение — реакция на него. Если во
входе названа наша компания, то тот, кто называет её своей, — менеджер.
В блоке «КОНТЕКСТ ДО (уже размечено)» строки идут со стороной:
«номер | [мм:сс] | сторона | текст» — это конец уже размеченной части
разговора, продолжай её последовательно: тот же человек — та же сторона.

Правила:
- размечай только строки из блока «РАЗМЕТЬ»; строки контекста до и после —
  лишь для понимания, их номера не возвращай;
- каждый номер из блока «РАЗМЕТЬ» — ровно один раз: i — номер строки,
  s — manager, client или unknown;
- не выдумывай: сомневаешься — unknown;
- текст строк не повторяй и не исправляй.`;

/** Строка для модели: фраза расшифровки (время начала и текст). */
export interface SpeakerLabelLine {
    startSec: number;
    text: string;
}

/** Что нужно для запроса по одному окну. */
export interface SpeakerLabelsRequest {
    /** Все строки для разметки; номер строки — её место в списке. */
    lines: readonly SpeakerLabelLine[];
    window: SpeakerLabelWindow;
    /**
     * Подписи строк до окна, уже размеченных предыдущими окнами (по номеру
     * строки): ими подписан контекст до окна.
     */
    assigned: readonly TranscriptSpeaker[];
    /** Названия наших организаций (настройка портала); пусто — строки нет. */
    ownOrgNames: readonly string[];
}

/** Текст строки для модели: одной строкой, не длиннее предела. */
function lineText(text: string): string {
    const flat = text.replace(/\s+/g, ' ').trim();

    return flat.length > SPEAKER_LABEL_LINE_MAX_CHARS
        ? `${flat.slice(0, SPEAKER_LABEL_LINE_MAX_CHARS).trimEnd()}…`
        : flat;
}

/** Строка входа: `номер | [мм:сс] | текст` или со стороной — `номер | [мм:сс] | сторона | текст`. */
export function renderSpeakerLabelLine(
    index: number,
    line: SpeakerLabelLine,
    speaker?: TranscriptSpeaker,
): string {
    const parts = [
        String(index),
        `[${formatTimecode(line.startSec)}]`,
        ...(speaker === undefined ? [] : [speaker]),
        lineText(line.text),
    ];

    return parts.join(' | ');
}

/** Строки с номерами в отрезке [from, to); `speakers` — подписи по номеру. */
function renderLines(
    lines: readonly SpeakerLabelLine[],
    from: number,
    to: number,
    speakers?: readonly TranscriptSpeaker[],
): string {
    return lines
        .slice(from, to)
        .map((line, offset) =>
            renderSpeakerLabelLine(
                from + offset,
                line,
                speakers?.[from + offset] ?? (speakers ? 'unknown' : undefined),
            ),
        )
        .join('\n');
}

/**
 * Вход модели (user): наша компания (если задана), уже размеченный хвост
 * предыдущего окна, размечаемые строки и контекст после (без подписей).
 * Пустые блоки не выводятся.
 */
export function buildSpeakerLabelsUserContent(
    input: SpeakerLabelsRequest,
): string {
    const { lines, window } = input;
    const names = normalizeOwnOrgNames(input.ownOrgNames);
    const blocks: string[] = [];
    if (names.length > 0) {
        blocks.push(
            `Наша компания (компания менеджера): ${names.map(name => `«${name}»`).join(', ')}.`,
        );
    }
    if (window.contextFrom < window.from) {
        blocks.push(
            `КОНТЕКСТ ДО (уже размечено):\n${renderLines(lines, window.contextFrom, window.from, input.assigned)}`,
        );
    }
    blocks.push(
        `РАЗМЕТЬ СТРОКИ ${window.from}–${window.to - 1}:\n${renderLines(lines, window.from, window.to)}`,
    );
    if (window.to < window.contextTo) {
        blocks.push(
            `КОНТЕКСТ ПОСЛЕ (не размечай):\n${renderLines(lines, window.to, window.contextTo)}`,
        );
    }

    return blocks.join('\n\n');
}

/**
 * Ответ модели → подписи строк окна [from, to). Не объект или нет массива
 * `labels` — null (запрос не удался). Номер вне окна, не целый или
 * незнакомая подпись — запись пропускается; номер с двумя разными подписями
 * — unknown. Хватает ли ответов, решает вызывающий (доля покрытия окна).
 */
export function parseSpeakerLabelsResponse(
    raw: unknown,
    from: number,
    to: number,
): Map<number, TranscriptSpeaker> | null {
    if (!isRecord(raw) || !Array.isArray(raw.labels)) return null;
    const labels = new Map<number, TranscriptSpeaker>();
    for (const item of raw.labels) {
        if (!isRecord(item)) continue;
        const index = item.i;
        const speaker = item.s;
        if (
            typeof index !== 'number' ||
            !Number.isInteger(index) ||
            index < from ||
            index >= to ||
            !isOneOf(TRANSCRIPT_SPEAKERS, speaker)
        ) {
            continue;
        }
        const previous = labels.get(index);
        labels.set(
            index,
            previous === undefined || previous === speaker
                ? speaker
                : 'unknown',
        );
    }

    return labels;
}
