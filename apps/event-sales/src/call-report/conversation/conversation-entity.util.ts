import {
    CALL_REPORT_ENTITY_TYPE_COMPANY,
    CALL_REPORT_ENTITY_TYPE_CONTACT,
    CALL_REPORT_ENTITY_TYPE_DEAL,
    CALL_REPORT_ENTITY_TYPE_LEAD,
    type TranscriptionConversationCandidate,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { CallContinuationCards } from '../contracts/call-continuation.contract';
import type { ConversationPairEntities } from './conversation-log.util';

/**
 * Сущность CRM записей при склейке: строка для сравнения («deal:9001»),
 * «разные сущности» и подпись карточки для модели («сделка «ООО Ромашка»»).
 * Чистые функции: без DI, Bitrix и Prisma.
 */

/** Где у строки сущность CRM. */
type EntityFields = Pick<TranscriptionPipelineView, 'entityType' | 'entityId'>;

const isFilled = (value: string | null): value is string =>
    value !== null && value.trim() !== '';

/** Как называть карточку CRM модели. Тип не из списка — «карточка». */
const ENTITY_TYPE_TITLES: Readonly<Record<string, string>> = {
    [CALL_REPORT_ENTITY_TYPE_DEAL]: 'сделка',
    [CALL_REPORT_ENTITY_TYPE_LEAD]: 'лид',
    [CALL_REPORT_ENTITY_TYPE_COMPANY]: 'компания',
    [CALL_REPORT_ENTITY_TYPE_CONTACT]: 'контакт',
};

const UNKNOWN_ENTITY_TITLE = 'карточка';

/**
 * Сущность CRM одной строкой («deal:9001»): так сравниваются записи цепочки.
 * Не задан тип или номер — null.
 */
export function conversationEntityOf(
    entityType: string | null,
    entityId: string | null,
): string | null {
    return isFilled(entityType) && isFilled(entityId)
        ? `${entityType}:${entityId}`
        : null;
}

/** Сущность CRM строки расшифровки одной строкой; не задана — null. */
export const rowEntityOf = (row: EntityFields): string | null =>
    conversationEntityOf(row.entityType, row.entityId);

/**
 * Записи привязаны к разным сущностям CRM (или у одной из них сущность не
 * задана) — пара найдена перезвоном из другой карточки.
 */
export function isOtherEntity(
    left: EntityFields,
    right: EntityFields,
): boolean {
    const entity = rowEntityOf(left);

    return entity === null || entity !== rowEntityOf(right);
}

/** Подпись карточки для модели: «сделка», «контакт «Иванов Пётр»». */
export function entityTitleOf(
    entityType: string | null,
    entityName: string | null,
): string {
    const title =
        (entityType === null ? undefined : ENTITY_TYPE_TITLES[entityType]) ??
        UNKNOWN_ENTITY_TITLE;

    return isFilled(entityName) ? `${title} «${entityName.trim()}»` : title;
}

/** Сущности CRM пары записей для журнала, если карточки разные; одна карточка — null. */
export function pairEntitiesOf(
    previous: EntityFields,
    next: EntityFields,
): ConversationPairEntities | null {
    return isOtherEntity(previous, next)
        ? {
              previous: rowEntityOf(previous) ?? 'не задана',
              next: rowEntityOf(next) ?? 'не задана',
          }
        : null;
}

/**
 * Подписи карточек пары для модели: одна и та же карточка или две разные.
 * Название берётся из `names` по номеру записи, если оно есть.
 */
export function pairCardsOf(
    previous: EntityFields & Pick<TranscriptionPipelineView, 'id'>,
    next: EntityFields & Pick<TranscriptionPipelineView, 'id'>,
    names: ReadonlyMap<number, string>,
): CallContinuationCards {
    const title = (row: typeof previous): string =>
        entityTitleOf(row.entityType, names.get(Number(row.id)) ?? null);

    return isOtherEntity(previous, next)
        ? { kind: 'different', previous: title(previous), next: title(next) }
        : {
              kind: 'same',
              card: entityTitleOf(
                  next.entityType,
                  names.get(Number(next.id)) ??
                      names.get(Number(previous.id)) ??
                      null,
              ),
          };
}

/** Названия сущностей CRM кандидатов по номеру записи — только заданные. */
export function entityNamesOf(
    candidates: readonly TranscriptionConversationCandidate[],
): ReadonlyMap<number, string> {
    const names = new Map<number, string>();
    for (const candidate of candidates) {
        if (isFilled(candidate.entityName)) {
            names.set(candidate.id, candidate.entityName.trim());
        }
    }

    return names;
}
