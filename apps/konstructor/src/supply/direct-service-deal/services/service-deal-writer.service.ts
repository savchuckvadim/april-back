import {
    BadGatewayException,
    ConflictException,
    GatewayTimeoutException,
    Injectable,
    Logger,
} from '@nestjs/common';
import {
    bitrixErrorText,
    BitrixService,
    IBXDeal,
    isBitrixNotFound,
    readBitrixErrorBody,
} from '@lib/bitrix';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { delay } from '@lib/shared';
import { toPositiveId } from '../../init-supply/lib/init-supply-contacts';
import type { HandoverContext, HandoverTarget } from '../lib/handover-context';
import { buildHandoverOrigin } from '../lib/handover-origin';
import { buildServiceDealValues } from '../lib/service-deal-values';
import { ServiceDealFinderService } from './service-deal-finder.service';

/** Паузы перед поиском сделки, если Битрикс не ответил на создание. */
export const LOST_ANSWER_DELAYS_MS: readonly number[] = [2_000, 4_000, 8_000];

/** Лимит частоты запросов: Битрикс до создания не дошёл. */
const QUERY_LIMIT_EXCEEDED = 'QUERY_LIMIT_EXCEEDED';

/** Битрикс отказал, сделки точно нет: ошибка в полях или лимит запросов. */
const isRefusal = (error: unknown): boolean => {
    const { status, code } = readBitrixErrorBody(error);
    return (
        code === QUERY_LIMIT_EXCEEDED ||
        (status !== null && status >= 400 && status < 500)
    );
};

/**
 * Запись сервисной сделки: создание новой или обновление выбранной.
 *
 * Создание идёт без автоповтора, и у сделки есть метка операции. Битрикс не
 * ответил вовремя: ищем сделку по метке, повтор запроса начинает с того же
 * поиска. Поэтому вторая сделка от одного нажатия не появляется.
 *
 * Перед созданием сервисные сделки ищутся ещё раз: пока окно было открыто,
 * передать продажу мог другой сотрудник.
 */
@Injectable()
export class ServiceDealWriterService {
    private readonly logger = new Logger(ServiceDealWriterService.name);

    constructor(private readonly finder: ServiceDealFinderService) {}

    async write(context: HandoverContext): Promise<HandoverTarget> {
        const category = context.portalModel.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.service_base,
        );
        if (!category) {
            throw new UserInputException(
                'На портале нет сервисной воронки сделок: передавать некуда',
            );
        }
        const values = buildServiceDealValues(context, category.bitrixId);
        return context.dto.mode === 'update'
            ? await this.update(context, values, category.bitrixId)
            : await this.create(context, values);
    }

    private async create(
        context: HandoverContext,
        values: Partial<IBXDeal>,
    ): Promise<HandoverTarget> {
        const { bitrix, contactIds, dto } = context;
        const started = await this.check(() =>
            this.finder.findByOperation(bitrix, dto.operationId),
        );
        if (started) {
            // до повтора менеджер мог поправить поля окна
            await this.save(bitrix, started, values);
            return { dealId: started, action: 'created', isNew: false };
        }
        await this.assertNoUnseenDeal(context);
        const dealId = await this.add(bitrix, dto.operationId, {
            ...values,
            ...buildHandoverOrigin(dto.operationId),
            ...(contactIds.length
                ? { CONTACT_IDS: contactIds.map(String) }
                : {}),
        });
        return { dealId, action: 'created', isNew: true };
    }

    /**
     * Сервисная сделка, которой менеджер в окне не видел: её создали позже или
     * проверка в окне не удалась. «Создать новую» он выбирал без неё, поэтому
     * выбирает заново.
     */
    private async assertNoUnseenDeal(context: HandoverContext): Promise<void> {
        const found = await this.check(() => this.finder.find(context));
        if (!found || found.id === context.dto.knownServiceDealId) return;
        const where =
            found.matchedBy === 'link'
                ? 'По этой сделке уже есть'
                : 'У компании уже есть открытая';
        throw new ConflictException(
            `${where} сервисная сделка № ${found.id}. Закройте окно передачи и откройте его снова: там её можно обновить или создать новую`,
        );
    }

    /** Без ответа на поиск создавать сделку нельзя: она может уже быть. */
    private async check<T>(search: () => Promise<T>): Promise<T> {
        try {
            return await search();
        } catch (error) {
            throw new BadGatewayException(
                `Битрикс не ответил, есть ли уже сервисная сделка: ${bitrixErrorText(error)}. Нажмите «Передать» ещё раз`,
            );
        }
    }

    private async add(
        bitrix: BitrixService,
        operationId: string,
        values: Partial<IBXDeal>,
    ): Promise<number> {
        try {
            const response = await bitrix.deal.set(values, undefined, {
                retries: 0,
            });
            const dealId = toPositiveId(response?.result);
            if (dealId) return dealId;
        } catch (error) {
            if (isRefusal(error)) {
                throw new BadGatewayException(
                    `Битрикс не создал сервисную сделку: ${bitrixErrorText(error)}`,
                );
            }
            this.logger.warn(
                `Ответ на создание сервисной сделки не пришёл (${operationId}): ${bitrixErrorText(error)}`,
            );
        }
        return await this.findLost(bitrix, operationId);
    }

    /** Сделка могла создаться, хотя ответ не дошёл. */
    private async findLost(
        bitrix: BitrixService,
        operationId: string,
    ): Promise<number> {
        for (const pause of LOST_ANSWER_DELAYS_MS) {
            await delay(pause);
            try {
                const dealId = await this.finder.findByOperation(
                    bitrix,
                    operationId,
                );
                if (dealId) return dealId;
            } catch (error) {
                this.logger.warn(
                    `Поиск сервисной сделки по метке ${operationId} не удался: ${bitrixErrorText(error)}`,
                );
            }
        }
        throw new GatewayTimeoutException(
            'Битрикс не ответил вовремя. Подождите минуту и нажмите «Передать» ещё раз: если сделка уже создана, вторая не появится',
        );
    }

    private async update(
        context: HandoverContext,
        values: Partial<IBXDeal>,
        categoryId: string,
    ): Promise<HandoverTarget> {
        const { bitrix, companyId, dto } = context;
        const dealId = toPositiveId(dto.targetDealId);
        if (!dealId) {
            throw new UserInputException(
                'Не выбрана сервисная сделка, которую нужно обновить',
            );
        }
        const target = await this.readTarget(bitrix, dealId);
        if (!target || String(target.CATEGORY_ID) !== String(categoryId)) {
            throw new UserInputException(
                `Сделки ${dealId} нет в сервисной воронке: откройте окно передачи заново`,
            );
        }
        if (toPositiveId(target.COMPANY_ID) !== companyId) {
            throw new UserInputException(
                `Сервисная сделка ${dealId} относится к другой компании`,
            );
        }
        if (target.CLOSED === 'Y') {
            throw new UserInputException(
                `Сервисная сделка ${dealId} уже закрыта: создайте новую`,
            );
        }
        await this.save(bitrix, dealId, values);
        return { dealId, action: 'updated', isNew: false };
    }

    /** Обновляемая сделка; её уже удалили — null. */
    private async readTarget(
        bitrix: BitrixService,
        dealId: number,
    ): Promise<IBXDeal | null> {
        try {
            return (await bitrix.deal.get(dealId))?.result ?? null;
        } catch (error) {
            if (isBitrixNotFound(error)) return null;
            throw new BadGatewayException(
                `Сервисная сделка № ${dealId} не прочитана: ${bitrixErrorText(error)}. Нажмите «Передать» ещё раз`,
            );
        }
    }

    private async save(
        bitrix: BitrixService,
        dealId: number,
        values: Partial<IBXDeal>,
    ): Promise<void> {
        try {
            await bitrix.deal.update(dealId, values);
        } catch (error) {
            throw new BadGatewayException(
                `Битрикс не записал сервисную сделку № ${dealId}: ${bitrixErrorText(error)}`,
            );
        }
    }
}
