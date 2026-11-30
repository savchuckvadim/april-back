import {
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_NONE,
    isCardEntityType,
    type CallReportEntityType,
} from '@lib/call-lib';

/** Сущность звонка в задании конвейера (имя поля `dealId` историческое). */
export interface CallEntityRef {
    entityType?: CallReportEntityType;
    /** Номер сделки, лида, компании или контакта; у «нет сущности» — 0. */
    dealId: number;
}

/**
 * Сущность звонка для строки расшифровки и записей ais: тип и номер
 * строками. «Нет сущности» — пусто (в базу пишется NULL). Тип не задан
 * (старые задания) — сделка, как всегда.
 */
export function entityColumnsOf(ref: CallEntityRef): {
    entityType?: string;
    entityId?: string;
} {
    if (ref.entityType === CALL_REPORT_ENTITY_TYPE_NONE) return {};
    return {
        entityType: ref.entityType ?? CALL_REPORT_ENTITY_TYPE_DEAL,
        entityId: String(ref.dealId),
    };
}

/** Сущность звонка для записей ais: тип и номер; «нет сущности» — пусто. */
export function aiEntityOf(ref: CallEntityRef): {
    entity_type?: string;
    entity_id?: number;
} {
    if (ref.entityType === CALL_REPORT_ENTITY_TYPE_NONE) return {};
    return {
        entity_type: ref.entityType ?? CALL_REPORT_ENTITY_TYPE_DEAL,
        entity_id: ref.dealId,
    };
}

/**
 * У звонка бывает карточка «AI-анализ звонков» и записи в таймлайне: его
 * сущность — сделка или лид и задание не просит обойтись без карточки.
 */
export const hasCardOf = (
    ref: CallEntityRef & { skipCard?: boolean },
): boolean => ref.skipCard !== true && isCardEntityType(ref.entityType);
