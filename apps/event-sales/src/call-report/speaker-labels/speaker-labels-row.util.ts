import type { TranscriptionPipelineView } from '@lib/call-lib';
import type { SpeakerLabelsService } from './speaker-labels.service';

/** Разметка, как её видят пути разбора: только сам вызов. */
export type SpeakerLabeller = Pick<SpeakerLabelsService, 'ensureSpeakerLabels'>;

/**
 * Строка с подписями говорящих для путей, которые разбирают уже сохранённую
 * расшифровку (повторный разбор, догон, проверки, склейка записей): разметки
 * нет (сервис не подключён) или у строки нет домена — строка как есть.
 */
export function labelledRowOf(
    labeller: SpeakerLabeller | undefined,
    row: TranscriptionPipelineView,
): Promise<TranscriptionPipelineView> {
    return labeller && row.domain
        ? labeller.ensureSpeakerLabels(row, row.domain)
        : Promise.resolve(row);
}
