import {
    callActor,
    callEntity,
    CallContextAnnotation,
} from '@lib/core/call-context';
import {
    CALL_REPORT_ENTITY_TYPE_COMPANY,
    CALL_REPORT_ENTITY_TYPE_CONTACT,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    CALL_REPORT_ENTITY_TYPE_NONE,
    CallReportEntityType,
} from '@lib/call-lib/transcription/types/transcription-pipeline.types';

/** Поля джоба разбора звонков, по которым видно, ради чего он идёт. */
interface CallReportJobRef {
    domain: string;
    /** Владелец звонка: id сделки, а у `entityType: 'lead'` — лида. */
    dealId?: number;
    entityType?: CallReportEntityType;
    /** Кто звонил. */
    callerUserId?: number;
}

/** Тип карточки для подписи: сделка, лид, компания или контакт (старые задания — сделка). */
function contextEntityTypeOf(
    type: CallReportEntityType | undefined,
): 'deal' | 'lead' | 'company' | 'contact' {
    if (type === CALL_REPORT_ENTITY_TYPE_LEAD) return 'lead';
    if (type === CALL_REPORT_ENTITY_TYPE_COMPANY) return 'company';
    if (type === CALL_REPORT_ENTITY_TYPE_CONTACT) return 'contact';
    return 'deal';
}

/**
 * Подпись тревог и журнала сбоев Битрикса для джобов разбора звонков:
 * портал всегда, карточка и сотрудник — у джобов одного звонка.
 */
export function callReportJobCallContext(
    data: CallReportJobRef,
): CallContextAnnotation {
    return {
        domain: data.domain,
        entity:
            data.entityType === CALL_REPORT_ENTITY_TYPE_NONE
                ? undefined
                : callEntity(contextEntityTypeOf(data.entityType), data.dealId),
        actor: callActor(data.callerUserId),
    };
}
