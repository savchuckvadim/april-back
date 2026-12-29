import {
    PbxEntityType,
    PortalModel,
} from '@lib/portal-lib/portal/services/portal.model';
import type { PbxSalesEventFieldCode } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';

/**
 * Поля обзвона ТМЦ на компании и сделке. Заполняет бизнес-процесс перед
 * вебхуком; `sentAt` пишет бэкенд, когда запуск отработал.
 *
 * Отдельно от полей обзвона ОП (`xo_*`, `op_xo_revive_*`): по тем ищет
 * подстраховка ХО, и клиента ТМЦ она дослала бы как обычный обзвон отдела
 * продаж.
 */
export const TMC_COLD_FIELD_CODES = {
    queuedAt: 'op_tmc_xo_queued_at',
    sentAt: 'op_tmc_xo_sent_at',
    name: 'op_tmc_xo_name',
    date: 'op_tmc_xo_date',
    responsible: 'op_tmc_xo_responsible',
    created: 'op_tmc_xo_created',
    isForce: 'op_tmc_xo_is_force',
} as const satisfies Record<string, PbxSalesEventFieldCode>;

export type TmcColdField = keyof typeof TMC_COLD_FIELD_CODES;

/** Сущности, с которых запускают обзвон ТМЦ. */
export type TmcColdEntity = Extract<PbxEntityType, 'company' | 'deal'>;

/** UF-имя поля; null — поле на портале не установлено. */
export const tmcColdFieldName = (
    portal: PortalModel,
    entity: TmcColdEntity,
    field: TmcColdField,
): string | null => {
    const found = portal.getEntityFieldByCode(
        entity,
        TMC_COLD_FIELD_CODES[field],
    );
    return found ? portal.getFieldBitrixId(found) : null;
};

/**
 * Что записать в карточку запуска, когда он отработал: «отправлен» — чтобы
 * подстраховка его не досылала, «с очищением» — снять: забрать клиента
 * выбирают один раз.
 */
export const tmcColdDoneFields = (
    portal: PortalModel,
    entity: TmcColdEntity,
    stamp: string,
): Record<string, string> => {
    const sentAt = tmcColdFieldName(portal, entity, 'sentAt');
    const isForce = tmcColdFieldName(portal, entity, 'isForce');
    return {
        ...(sentAt ? { [sentAt]: stamp } : {}),
        ...(isForce ? { [isForce]: '0' } : {}),
    };
};
