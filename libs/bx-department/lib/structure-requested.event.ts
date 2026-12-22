/**
 * Событие «запросили структуру отделов портала»: фронт приложений первым
 * запросом после старта просит структуру, и по этому событию приложение
 * может сделать полезное в фоне (kpi-report-sales подтягивает свежие записи
 * хранилища). Шлётся, только если в приложении подключён EventEmitterModule;
 * ответ ручки событие не задерживает.
 */
export const BX_DEPARTMENT_STRUCTURE_REQUESTED_EVENT =
    'bx-department.structure-requested' as const;

export interface BxDepartmentStructureRequestedEvent {
    domain: string;
}
