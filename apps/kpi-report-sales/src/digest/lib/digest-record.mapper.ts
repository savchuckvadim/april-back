/**
 * Сырой элемент lists.element.get → компактная запись дайджеста.
 *
 * Значения свойств Битрикс отдаёт объектами `{ valueId: value }` (или
 * массивами) — скаляры вынимаются как в SalesListReaderService. Выпадающие
 * списки резолвятся по bitrixId элемента из слепка портала. Даты
 * нормализуются к `YYYY-MM-DD HH:mm:ss` в ЛОКАЛЬНОМ времени портала без
 * пересчёта зон — часы дайджеста должны совпадать с тем, что видит менеджер.
 */
import { KPI_DIGEST_COMMENT_LIMIT } from '../constants/digest.const';
import type { KpiDigestRecordDto } from '../dto/digest-response.dto';
import type {
    DigestListField,
    DigestListFields,
} from './digest-list-fields.util';
import type { ListElementRow } from './digest-page-loader';
import {
    firstScalar,
    normalizeBitrixDateTime,
    resolveCompanyId,
    scalarsOf,
} from '../../shared/lib/list-element-value.util';

// Разбор значений свойств и дат общий с «К исполнению» KPI-отчёта и
// хранилищем показателей по дням (shared); отсюда — прежний публичный путь
// для соседей дайджеста.
export { firstScalar, normalizeBitrixDateTime, scalarsOf };

/** Значение свойства из элемента по любому из известных ключей поля. */
export function rawOf(
    item: ListElementRow,
    field: DigestListField | undefined,
): unknown {
    if (!field) return undefined;
    for (const key of field.valueKeys) {
        if (item[key] !== undefined) return item[key];
    }
    return undefined;
}

export function mapListElementToRecord(
    item: ListElementRow,
    fields: DigestListFields,
    commentLimit: number = KPI_DIGEST_COMMENT_LIMIT,
): KpiDigestRecordDto {
    const typeItem = fields.itemsByValue.eventType.get(
        firstScalar(rawOf(item, fields.eventType)) ?? '',
    );
    const actionItem = fields.itemsByValue.eventAction.get(
        firstScalar(rawOf(item, fields.eventAction)) ?? '',
    );
    const resultItem = fields.itemsByValue.resultStatus.get(
        firstScalar(rawOf(item, fields.resultStatus)) ?? '',
    );
    const reasonItem = fields.itemsByValue.noresultReason.get(
        firstScalar(rawOf(item, fields.noresultReason)) ?? '',
    );

    const eventDate =
        normalizeBitrixDateTime(firstScalar(rawOf(item, fields.eventDate))) ??
        normalizeBitrixDateTime(firstScalar(item.DATE_CREATE));
    const planDate = normalizeBitrixDateTime(
        firstScalar(rawOf(item, fields.planDate)),
    );

    const comment = scalarsOf(rawOf(item, fields.comment)).join(' ').trim();
    const crmRefs = scalarsOf(rawOf(item, fields.crm));
    const rawId = item.ID;

    return {
        id:
            typeof rawId === 'string' || typeof rawId === 'number'
                ? String(rawId)
                : '',
        userId: Number(firstScalar(rawOf(item, fields.responsible))) || 0,
        typeCode: typeItem?.code ?? null,
        typeName: typeItem?.name ?? null,
        actionCode: actionItem?.code ?? null,
        actionName: actionItem?.name ?? null,
        eventDate,
        planDate,
        resultCode: resultItem?.code ?? null,
        noresultReason: reasonItem?.code ?? null,
        comment:
            comment.length > commentLimit
                ? `${comment.slice(0, commentLimit)}…`
                : comment,
        name: typeof item.NAME === 'string' ? item.NAME : '',
        crmRefs,
        companyId: resolveCompanyId(rawOf(item, fields.crmCompany), crmRefs),
    };
}
