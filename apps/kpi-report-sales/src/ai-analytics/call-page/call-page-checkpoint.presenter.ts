/**
 * Пункт методики на странице звонка: подпись статуса и тон для показа
 * (правка ревью 02.12.2026) — фронт красит пункт по тону и не знает вида
 * пункта: у ошибки «выполнен» — «ошибка допущена», и по статусу она вышла
 * бы зелёной. Чистые функции.
 */
import { checkpointToneOf } from '@lib/call-lib/call-report/methodology/methodology-tone';
import {
    CALL_PAGE_CHECKPOINT_ERROR_STATUS_TITLES,
    CALL_PAGE_CHECKPOINT_STATUS_TITLES,
    CALL_PAGE_CHECKPOINT_UNCHECKED_TITLE,
    type CallPageCheckpointStatus,
} from './call-page.const';
import type { CallPageCheckpointView } from './call-page.types';
import type { CallPageCheckpointDto } from './dto/call-page-methodology.dto';

/** Подпись статуса: не проверен из-за сбоя, у ошибки — «ошибка допущена / нет». */
function statusTitleOf(
    checkpoint: CallPageCheckpointView,
    status: CallPageCheckpointStatus,
): string {
    if (checkpoint.unchecked === true) {
        return CALL_PAGE_CHECKPOINT_UNCHECKED_TITLE;
    }
    return (
        checkpoint.kind === 'error'
            ? CALL_PAGE_CHECKPOINT_ERROR_STATUS_TITLES
            : CALL_PAGE_CHECKPOINT_STATUS_TITLES
    )[status];
}

/** Пункт для ответа страницы. */
export function presentCallPageCheckpoint(
    checkpoint: CallPageCheckpointView,
    status: CallPageCheckpointStatus,
    highlightId: string | null,
): CallPageCheckpointDto {
    return {
        title: checkpoint.title,
        status,
        statusTitle: statusTitleOf(checkpoint, status),
        tone: checkpointToneOf(status, checkpoint.kind),
        mandatory: checkpoint.mandatory,
        quote: checkpoint.quote,
        highlightId,
        ...(checkpoint.kind ? { kind: checkpoint.kind } : {}),
        ...(checkpoint.subject ? { subject: checkpoint.subject } : {}),
        ...(checkpoint.unchecked ? { unchecked: checkpoint.unchecked } : {}),
    };
}
