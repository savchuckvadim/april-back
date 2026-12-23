import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';

/** Сущность, на которой лежат поля прозвона. */
export type PozvonFieldEntity = 'deal' | 'company';

/** Коды полей прозвона (реестр portal-lib, `pbx-sales-event-field.type.ts`). */
export const POZVON_FIELD_CODES = {
    /** «ОП Прозвон: дата запуска» — пишет прозвон. */
    lastAt: 'op_pozvon_last_at',
    /** «ОП Прозвон: сколько раз» — пишет прозвон. */
    count: 'op_pozvon_count',
    /**
     * «ОП Прозвон: поставлен в очередь» — ставит БП перед вебхуком,
     * стирает прозвон, когда отработал. Непустая метка = прозвон по
     * клиенту не отработал, её досылает подстраховка.
     */
    queuedAt: 'op_pozvon_queued_at',
} as const;

/** UF-ключ поля сделки/компании по коду; null — поле не установлено. */
export const pozvonFieldKey = (
    portal: PortalModel,
    entity: PozvonFieldEntity,
    code: string,
): string | null => {
    const field = portal.getEntityFieldByCode(entity, code);
    return field?.bitrixId ? `UF_CRM_${field.bitrixId}` : null;
};

/**
 * След прозвона для фильтров Битрикса: когда запускали и сколько раз.
 *
 * Счётчик читается из ТЕКУЩЕЙ строки сущности и увеличивается на единицу:
 * в режиме прозвона не создаётся ни задачи, ни сделки ХО, ни строки KPI,
 * поэтому иначе настойчивость обзвона нигде не видна. Пишется и при
 * отправке, и при перезапуске. Поля не установлены на портале — молча
 * ничего не пишем: работа важнее следа.
 */
export const pozvonTraceFields = (
    portal: PortalModel,
    entity: PozvonFieldEntity,
    current: Record<string, unknown> | null,
    now: string,
): Record<string, string | number> => {
    const fields: Record<string, string | number> = {};
    const lastAtKey = pozvonFieldKey(portal, entity, POZVON_FIELD_CODES.lastAt);
    if (lastAtKey) fields[lastAtKey] = now;
    const countKey = pozvonFieldKey(portal, entity, POZVON_FIELD_CODES.count);
    if (countKey) fields[countKey] = nextCount(current?.[countKey]);
    return fields;
};

/** Текущее значение счётчика + 1; мусор и пустота считаются нулём. */
const nextCount = (raw: unknown): number => {
    const value = Number(
        typeof raw === 'string' || typeof raw === 'number' ? raw : 0,
    );
    return (Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0) + 1;
};
