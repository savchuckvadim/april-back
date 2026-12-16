/**
 * Как холодный старт обращается с СУЩЕСТВУЮЩЕЙ работой клиента при записи
 * (`ColdCallV2UseCase.flow` → deal-flow, entity-flow).
 */
export interface ColdFlowOptions {
    /**
     * «Клиент в работе → поставить работающему» (`busy=assign`): основная и
     * компания остаются на своих ответственных, принятие работы
     * (`acceptWork`, `manager_op`) не пишется, адресного ХО нет; из полей
     * события в основную и компанию идёт только строка истории
     * (`KEEP_WORK_ENTITY_CODES`) — ось планов и статусы не трогаются.
     */
    keepWork: boolean;
    /**
     * Возвращать ли основную в «Холодные». При обычном старте — всегда; при
     * `keepWork` — по настройке портала `xo_start_busy_reset_base_stage`.
     */
    resetBaseStage: boolean;
}

/** Обычный холодный старт: основная — ответственному обзвона и в «Холодные». */
export const COLD_FLOW_DEFAULT_OPTIONS: ColdFlowOptions = {
    keepWork: false,
    resetBaseStage: true,
};
