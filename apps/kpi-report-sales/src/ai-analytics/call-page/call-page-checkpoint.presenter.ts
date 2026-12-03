/**
 * Пункт методики на странице звонка: подпись статуса и тон для показа
 * (правка ревью 02.12.2026) — фронт красит пункт по тону и не знает вида
 * пункта: у ошибки «выполнен» — «ошибка допущена», и по статусу она вышла
 * бы зелёной. Спорный вердикт (проверка вердиктов методики) — «Спорно» с
 * причинами и нейтральным тоном: ненадёжный вердикт не подаётся фактом.
 * Чистые функции.
 */
import { CHECKPOINT_DISPUTE_REASON_TITLES } from '@lib/call-lib/call-report/methodology/methodology-verify.const';
import { checkpointToneOf } from '@lib/call-lib/call-report/methodology/methodology-tone';
import { upperFirst } from '@lib/sales-ai-analytics';
import {
    CALL_PAGE_CHECKPOINT_DISPUTED_DEPENDENCY_TITLE,
    CALL_PAGE_CHECKPOINT_DISPUTED_TITLE,
    CALL_PAGE_CHECKPOINT_ERROR_STATUS_TITLES,
    CALL_PAGE_CHECKPOINT_STATUS_TITLES,
    CALL_PAGE_CHECKPOINT_UNCHECKED_TITLE,
    type CallPageCheckpointStatus,
} from './call-page.const';
import type { CallPageCheckpointView } from './call-page.types';
import type { CallPageCheckpointDto } from './dto/call-page-methodology.dto';

/**
 * Подпись статуса: не проверен из-за сбоя, спорно, правило от спорного
 * пункта не оценено, у ошибки — «ошибка допущена / нет».
 */
function statusTitleOf(
    checkpoint: CallPageCheckpointView,
    status: CallPageCheckpointStatus,
): string {
    if (checkpoint.unchecked === true) {
        return CALL_PAGE_CHECKPOINT_UNCHECKED_TITLE;
    }
    if (checkpoint.disputed === true)
        return CALL_PAGE_CHECKPOINT_DISPUTED_TITLE;
    if (checkpoint.dependsOnDisputed === true) {
        return CALL_PAGE_CHECKPOINT_DISPUTED_DEPENDENCY_TITLE;
    }
    return (
        checkpoint.kind === 'error'
            ? CALL_PAGE_CHECKPOINT_ERROR_STATUS_TITLES
            : CALL_PAGE_CHECKPOINT_STATUS_TITLES
    )[status];
}

/** Поля спорного пункта: пометка, коды причин и причины словами. */
function disputeFieldsOf(
    checkpoint: CallPageCheckpointView,
): Pick<
    CallPageCheckpointDto,
    'disputed' | 'disputeReasons' | 'disputeTitles'
> {
    if (checkpoint.disputed !== true) return {};
    const reasons = checkpoint.disputeReasons ?? [];
    return {
        disputed: true,
        disputeReasons: [...reasons],
        disputeTitles: reasons.map(reason =>
            upperFirst(CHECKPOINT_DISPUTE_REASON_TITLES[reason]),
        ),
    };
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
        tone: checkpointToneOf(
            status,
            checkpoint.kind,
            checkpoint.disputed === true,
        ),
        mandatory: checkpoint.mandatory,
        quote: checkpoint.quote,
        highlightId,
        ...(checkpoint.kind ? { kind: checkpoint.kind } : {}),
        ...(checkpoint.subject ? { subject: checkpoint.subject } : {}),
        ...(checkpoint.unchecked ? { unchecked: checkpoint.unchecked } : {}),
        ...disputeFieldsOf(checkpoint),
        ...(checkpoint.dependsOnDisputed
            ? { dependsOnDisputed: checkpoint.dependsOnDisputed }
            : {}),
        ...(checkpoint.group ? { group: checkpoint.group } : {}),
        ...(checkpoint.badge ? { badge: checkpoint.badge } : {}),
    };
}
