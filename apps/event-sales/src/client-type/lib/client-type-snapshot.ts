import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { ClientTypeCode } from './client-type.const';
import { ClientTypeFieldMap } from './client-type-field.map';

/** Уже загруженные строки сущностей клиента (поля Битрикса как есть). */
export interface ClientTypeSnapshotSources {
    company: object | null;
    deal: object | null;
    lead: object | null;
}

const asRow = (entity: object | null): Record<string, unknown> | null =>
    entity ? (entity as Record<string, unknown>) : null;

/**
 * Тип клиента на момент события — для записи KPI и «ОП История»: компания,
 * пусто — сделка, пусто — лид (решение владельца 10.12.2026). Читается
 * только из уже загруженных строк, в Битрикс не ходит; сравнение — по коду
 * варианта, id у сущностей разные. Поля нет на портале или значение пусто
 * везде — null, и поле записи не пишется.
 */
export function clientTypeSnapshot(
    portal: PortalModel,
    sources: ClientTypeSnapshotSources,
): ClientTypeCode | null {
    const fields = ClientTypeFieldMap.from(portal);
    return (
        fields.codeOf('company', asRow(sources.company)) ??
        fields.codeOf('deal', asRow(sources.deal)) ??
        fields.codeOf('lead', asRow(sources.lead))
    );
}
