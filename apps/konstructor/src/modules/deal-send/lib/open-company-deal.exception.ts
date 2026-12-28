import { DealCreateRejectedException } from './deal-create-rejected.exception';

/**
 * У компании уже есть открытая сделка: вторую конструктор не заводит. Обычный
 * отказ менеджеру, поэтому тревоги по нему нет.
 */
export class OpenCompanyDealException extends DealCreateRejectedException {
    constructor(dealId: number) {
        super(
            `У компании уже есть открытая сделка № ${dealId}: нажмите ⟳, чтобы открыть её`,
        );
    }
}
