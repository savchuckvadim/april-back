import { hasSpeakerLabels, type TranscriptSegment } from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';

/**
 * Метка «разбор шёл по расшифровке с подписями говорящих»: кладётся в
 * `extra.speakerLabels` разбора (ais.user_result), когда у сегментов, по
 * которым идёт сверка цитат, есть подписи «Менеджер» / «Клиент». Вызывающие
 * передают сюда те сегменты, из которых собрана расшифровка для модели в
 * этом прогоне (не перечитанную строку), поэтому по метке разборы с
 * разметкой говорящих отличаются от прежних. Подписей нет (разметка
 * выключена или не удалась) — разбор не меняется (тот же объект), метки нет.
 *
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Ключ метки внутри `extra` разбора. */
export const SPEAKER_LABELS_MARK_KEY = 'speakerLabels';

/** Разбор с меткой; остальные ключи `extra` (проходы, длинный разговор) целы. */
export function withSpeakerLabelsMark(
    dto: AgentCallAnalysisDto,
    segments: readonly TranscriptSegment[] | null,
): AgentCallAnalysisDto {
    if (!hasSpeakerLabels(segments)) return dto;

    return {
        ...dto,
        extra: { ...(dto.extra ?? {}), [SPEAKER_LABELS_MARK_KEY]: true },
    };
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Метка из разбора (`user_result`): шёл ли он с подписями говорящих. */
export function readSpeakerLabelsMark(userResult: unknown): boolean {
    return (
        isRecord(userResult) &&
        isRecord(userResult.extra) &&
        userResult.extra[SPEAKER_LABELS_MARK_KEY] === true
    );
}
