import { BadGatewayException, Injectable } from '@nestjs/common';
import { bitrixErrorText, BitrixService, IBXDeal } from '@lib/bitrix';
import { DealCreateRejectedException } from '../lib/deal-create-rejected.exception';
import { dealCreateRefusalOf } from '../lib/deal-create-refusal.util';
import { OpenCompanyDealException } from '../lib/open-company-deal.exception';

/** Где искать открытую сделку: компания и воронка новой. */
export interface OpenCompanyDealScope {
    /** Нет компании — искать не у кого. */
    companyId?: string;
    categoryId?: string;
    /** STAGE_ID, на которых сделка закончена. */
    finalStageIds: readonly string[];
    /** Ключ нажатия: сделка с такой меткой — наша же. */
    requestKey: string;
}

/**
 * Одна открытая сделка на компанию в воронке. Проверка стоит прямо перед
 * созданием: пока задание ждало Битрикс, сделку могли завести в CRM или из
 * другой вкладки.
 *
 * Правило то же, что у входа конструктора из карточки компании: не закрыта,
 * семантика стадии «в работе», стадия не из финальных. Строже его делать
 * нельзя: вход сделку бы не открыл, а создать новую здесь бы не дали. Разница
 * одна: вход видит сделки правами менеджера, а здесь видны и сделки коллег.
 */
@Injectable()
export class OpenCompanyDealService {
    async assertNone(
        bitrix: BitrixService,
        scope: OpenCompanyDealScope,
    ): Promise<void> {
        if (!scope.companyId) return;
        const open = (await this.list(bitrix, scope)).filter(
            deal =>
                (deal.STAGE_SEMANTIC_ID ?? 'P') === 'P' &&
                !scope.finalStageIds.includes(deal.STAGE_ID),
        );
        // свою сделку (ответ Битрикса не дошёл) вернёт поиск по метке
        const isOurs = open.some(deal => deal.ORIGIN_ID === scope.requestKey);
        if (!open.length || isOurs) return;
        const [deal] = open;
        throw new OpenCompanyDealException(
            Number(deal.ID),
            await this.responsibleOf(bitrix, deal),
        );
    }

    /** Кто ведёт сделку; имя не прочиталось — отказ обходится без него. */
    private async responsibleOf(
        bitrix: BitrixService,
        { ASSIGNED_BY_ID }: IBXDeal,
    ): Promise<string | null> {
        if (!ASSIGNED_BY_ID) return null;
        try {
            const response = await bitrix.user.get({ ID: ASSIGNED_BY_ID }, [
                'NAME',
                'LAST_NAME',
            ]);
            const user = response?.result?.[0];
            return (
                [user?.LAST_NAME, user?.NAME].filter(Boolean).join(' ') || null
            );
        } catch {
            return null;
        }
    }

    private async list(
        bitrix: BitrixService,
        { companyId, categoryId }: OpenCompanyDealScope,
    ): Promise<IBXDeal[]> {
        try {
            const response = await bitrix.deal.getList(
                {
                    COMPANY_ID: companyId,
                    CATEGORY_ID: categoryId,
                    CLOSED: 'N',
                },
                [
                    'ID',
                    'STAGE_ID',
                    'STAGE_SEMANTIC_ID',
                    'ORIGIN_ID',
                    'ASSIGNED_BY_ID',
                ],
                { ID: 'DESC' },
            );
            // ответ без списка «сделок нет» не означает
            if (Array.isArray(response?.result)) return response.result;
        } catch (error) {
            const text = `Битрикс не показал сделки компании: ${bitrixErrorText(error)}`;
            throw dealCreateRefusalOf(error) === 'rejected'
                ? new DealCreateRejectedException(text)
                : new BadGatewayException(text);
        }
        throw new BadGatewayException(
            'Битрикс не показал сделки компании: ответ без списка',
        );
    }
}
