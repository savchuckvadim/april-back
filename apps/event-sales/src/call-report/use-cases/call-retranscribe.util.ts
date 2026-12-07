import {
    CALL_REPORT_ENTITY_TYPE_COMPANY,
    CALL_REPORT_ENTITY_TYPE_CONTACT,
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    CALL_REPORT_ENTITY_TYPE_NONE,
    isCardEntityType,
    type CallReportEntityType,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { portalCardFlagsOf } from './call-card-setting.util';
import type { CallReportJobPayload } from './call-report-pipeline.use-case';

/** Причины, по которым строку нельзя перераспознать (текст — для админки). */
export const RETRANSCRIBE_REASONS = {
    notFound: 'Расшифровка с таким номером не найдена.',
    foreignPortal: 'Расшифровка относится к другому порталу.',
    noCall: 'У строки нет данных звонка (номер дела и ключ звонка): перераспознать её нельзя.',
    busy: 'Звонок сейчас в обработке — дождитесь её окончания и повторите.',
    notQueued: 'Не удалось поставить звонок в очередь.',
} as const;

/** Типы сущности, у которых в строке расшифровки есть номер. */
const ENTITY_TYPES: readonly string[] = [
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    CALL_REPORT_ENTITY_TYPE_COMPANY,
    CALL_REPORT_ENTITY_TYPE_CONTACT,
];

const positive = (value: string | null): number | undefined => {
    const parsed = Number(value);
    return Number.isInteger(parsed) && parsed > 0 ? parsed : undefined;
};

/** Строка в обработке: звонок идёт обычным путём, повторное распознавание ему ни к чему. */
export const isRowBusy = (row: Pick<TranscriptionPipelineView, 'status'>) =>
    row.status === 'queued' || row.status === 'processing';

/**
 * Сущность звонка по строке расшифровки: сделка, лид, компания или контакт
 * с номером; пустые тип и номер — звонок без сущности; всё остальное
 * (неизвестный тип, тип без номера) — null.
 */
function entityOfRow(
    row: TranscriptionPipelineView,
): { entityType: CallReportEntityType; dealId: number } | null {
    if (!row.entityType && !row.entityId) {
        return { entityType: CALL_REPORT_ENTITY_TYPE_NONE, dealId: 0 };
    }
    const dealId = positive(row.entityId);
    if (
        dealId === undefined ||
        !row.entityType ||
        !ENTITY_TYPES.includes(row.entityType)
    ) {
        return null;
    }
    return { entityType: row.entityType as CallReportEntityType, dealId };
}

/**
 * Задание TRANSCRIBE по строке расшифровки: тот же звонок (дело, сущность,
 * кто звонил), но с флагом повторного распознавания. Карточка — по настройке
 * портала `createSmartEnabled`: выключена — без карточки (skipCard); звонок
 * без сделки и лида остаётся без карточки всегда. `textOnly` — режим
 * «только расшифровка» (флаг в задании; нет — задание прежнее). null —
 * строка не звонок конвейера (нет ключа, дела или понятной сущности).
 */
export function retranscribePayloadOf(
    row: TranscriptionPipelineView,
    createSmartEnabled: boolean,
    textOnly = false,
): CallReportJobPayload | null {
    const activityId = positive(row.activityId);
    const entity = entityOfRow(row);
    if (
        !row.domain ||
        !row.dedupKey ||
        activityId === undefined ||
        entity === null
    ) {
        return null;
    }
    return {
        domain: row.domain,
        activityId,
        ...entity,
        callId: row.callId ?? undefined,
        callStartedAtIso: row.callStartedAt?.toISOString(),
        durationSec: positive(row.durationSec),
        callerUserId: positive(row.userId),
        ...portalCardFlagsOf(createSmartEnabled),
        ...(isCardEntityType(entity.entityType) ? {} : { skipCard: true }),
        retranscribe: true,
        ...(textOnly ? { textOnly: true } : {}),
    };
}
