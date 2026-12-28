import {
    BadGatewayException,
    ConflictException,
    GatewayTimeoutException,
    Injectable,
    Logger,
} from '@nestjs/common';
import { bitrixErrorText, BitrixService, IBXDeal } from '@lib/bitrix';
import { delay } from '@lib/shared';
import { DealCreateRejectedException } from '../lib/deal-create-rejected.exception';
import { dealCreateRefusalOf } from '../lib/deal-create-refusal.util';
import { buildDealOrigin } from '../lib/deal-origin';
import {
    DealCreateAttempt,
    DealCreateTraceService,
} from './deal-create-trace.service';

/** Как легаси addDeal: событие в живой ленте и уведомление ответственному. */
const DEAL_CREATE_PARAMS = { REGISTER_SONET_EVENT: 'Y' };
/** Без автоповтора ядра Bitrix: на таймауте сделка могла уже появиться. */
const DEAL_CREATE_CALL = { retries: 0 };

/** Пауза перед поиском сделки, если Битрикс не ответил на создание. */
export const LOST_ANSWER_PAUSE_MS = 2_000;
/** Столько Битрикс может дописывать сделку после обрыва: новую не создаём. */
export const DEAL_CREATE_SETTLE_MS = 60_000;

const LOST_ANSWER_TEXT =
    'Битрикс не ответил вовремя. Подождите минуту и нажмите ещё раз: если сделка уже создана, вторая не появится';

export interface DealCreateInput extends DealCreateAttempt {
    bitrix: BitrixService;
    /** Поля crm.deal.add без метки: её добавляет сервис. */
    fields: Partial<IBXDeal>;
}

export interface DealCreateResult {
    dealId: number;
    /** Сделка этим ключом уже была: вторую не создавали. */
    replayed: boolean;
}

/**
 * Создание сделки без дублей: одно нажатие — одна сделка, сколько бы раз
 * запрос ни повторили.
 *
 * У сделки есть метка нажатия (см. `buildDealOrigin`), у нажатия — след в
 * Redis. Битрикс отказал — сделки нет, повтор создаёт сразу. Битрикс не
 * ответил — сделку ищем по метке, а новую создаём не раньше, чем через минуту
 * тишины: всё это время Битрикс мог дописывать первую.
 */
@Injectable()
export class DealCreateService {
    private readonly logger = new Logger(DealCreateService.name);

    constructor(private readonly trace: DealCreateTraceService) {}

    async create(input: DealCreateInput): Promise<DealCreateResult> {
        const trace = await this.trace.take(input);
        switch (trace.kind) {
            case 'taken':
                return await this.add(input);
            case 'created':
                return { dealId: trace.dealId, replayed: true };
            case 'unknown':
                return await this.resume(input, trace.since);
            case 'busy':
                throw new ConflictException(
                    'Сделка по этому сохранению уже создаётся — повторите через несколько секунд',
                );
        }
    }

    private async add(input: DealCreateInput): Promise<DealCreateResult> {
        try {
            const response = await input.bitrix.deal.set(
                { ...input.fields, ...buildDealOrigin(input.requestKey) },
                DEAL_CREATE_PARAMS,
                DEAL_CREATE_CALL,
            );
            const dealId = Number(response?.result);
            if (dealId) return await this.remember(input, dealId, false);
        } catch (error) {
            const refusal = dealCreateRefusalOf(error);
            if (refusal) {
                await this.trace.release(input);
                const text = `Битрикс не создал сделку: ${bitrixErrorText(error)}`;
                throw refusal === 'rejected'
                    ? new DealCreateRejectedException(text)
                    : new BadGatewayException(text);
            }
            this.logger.warn(
                `${input.domain}: ответ на создание сделки не пришёл (${input.requestKey}) — ${bitrixErrorText(error)}`,
            );
        }
        return await this.findLost(input);
    }

    /** Сделка могла появиться, хотя ответ не дошёл. */
    private async findLost(input: DealCreateInput): Promise<DealCreateResult> {
        await this.trace.unknown(input);
        await delay(LOST_ANSWER_PAUSE_MS);
        const dealId = await this.findByOrigin(input);
        if (dealId) return await this.remember(input, dealId, false);
        throw new GatewayTimeoutException(LOST_ANSWER_TEXT);
    }

    /** Прошлая попытка без ответа: сначала ищем её сделку. */
    private async resume(
        input: DealCreateInput,
        since: number,
    ): Promise<DealCreateResult> {
        const dealId = await this.findByOrigin(input);
        if (dealId) return await this.remember(input, dealId, true);
        const isSettled = Date.now() - since >= DEAL_CREATE_SETTLE_MS;
        if (!isSettled || !(await this.trace.retake(input, since))) {
            throw new ConflictException(LOST_ANSWER_TEXT);
        }
        return await this.add(input);
    }

    /**
     * Сделка с меткой этого нажатия; нет такой — null. Метка сверяется и в
     * ответе: фильтр по незнакомому полю Битрикс молча пропускает, и последней
     * оказалась бы чужая сделка.
     */
    private async findByOrigin({
        bitrix,
        requestKey,
    }: DealCreateInput): Promise<number | null> {
        try {
            const response = await bitrix.deal.getList(
                buildDealOrigin(requestKey),
                ['ID', 'ORIGIN_ID'],
                { ID: 'DESC' },
            );
            const deal = response?.result?.[0];
            return deal?.ORIGIN_ID === requestKey
                ? Number(deal.ID) || null
                : null;
        } catch (error) {
            throw new BadGatewayException(
                `Битрикс не ответил, создана ли сделка: ${bitrixErrorText(error)}. Подождите минуту и нажмите ещё раз`,
            );
        }
    }

    private async remember(
        input: DealCreateInput,
        dealId: number,
        replayed: boolean,
    ): Promise<DealCreateResult> {
        await this.trace.created(input, dealId);
        return { dealId, replayed };
    }
}
