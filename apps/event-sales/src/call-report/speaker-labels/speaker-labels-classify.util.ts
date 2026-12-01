import {
    hasSpeakerLabels,
    renderTranscriptWithTimecodes,
    type TranscriptSegment,
} from '@lib/call-lib';

/** Из чего выбирается текст для классификатора типа звонка. */
export interface ClassificationInputSource {
    /** Склеенный разговор из нескольких записей; нет — одиночная запись. */
    stitched: string | undefined;
    /** Обычный текст расшифровки. */
    text: string;
    segments: readonly TranscriptSegment[] | null;
    /** Настройка портала «разметка говорящих». */
    speakerLabelsEnabled: boolean;
}

/**
 * Текст для классификатора типа звонка. Склеенный разговор — как раньше.
 * Разметка включена и у сегментов есть подписи — расшифровка с метками
 * времени и подписями «Менеджер» / «Клиент» (тот же вид, что у проходов
 * разбора и у склеенного разговора). Иначе — обычный текст, как раньше.
 *
 * Чистая функция: без DI, Bitrix и Prisma.
 */
export function classificationInputOf(
    source: ClassificationInputSource,
): string {
    if (source.stitched !== undefined) return source.stitched;
    if (!source.speakerLabelsEnabled || !hasSpeakerLabels(source.segments)) {
        return source.text;
    }

    return renderTranscriptWithTimecodes(source.segments ?? []) || source.text;
}
