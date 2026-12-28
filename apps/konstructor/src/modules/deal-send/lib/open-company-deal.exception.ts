import { DealCreateRejectedException } from './deal-create-rejected.exception';

/**
 * У компании уже есть открытая сделка: вторую конструктор не заводит. Обычный
 * отказ менеджеру, поэтому тревоги по нему нет. Сделка может быть чужой, и тогда
 * ⟳ её не откроет: по имени ответственного менеджер поймёт, к кому идти.
 */
export class OpenCompanyDealException extends DealCreateRejectedException {
    constructor(dealId: number, responsible: string | null = null) {
        const owner = responsible ? `, её ведёт ${responsible}` : '';
        super(
            `У компании уже есть открытая сделка № ${dealId}${owner}. Нажмите ⟳: сделка откроется, если у вас есть к ней доступ`,
        );
    }
}
