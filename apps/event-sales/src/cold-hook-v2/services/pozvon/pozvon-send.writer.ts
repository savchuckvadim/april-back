import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { getErrorDetails } from '@/shared';
import {
    composeStageId,
    getDuplicateCloseStageCode,
} from '../../../event-report/services/deal/deal-target-stage.calculator';
import { ColdBaseStageTarget } from '../../lib/cold-flow-options';
import { pozvonTraceFields, PozvonDeal } from '../../lib/cold-pozvon';

/** Итог отправки одного клиента. */
export interface PozvonSendOutcome {
    companyId: number;
    /** Сделка, уехавшая в стадию прозвона; 0 — не записалась. */
    dealId: number;
    /** Лишние основные, закрытые в «Дубль». */
    closed: number[];
    /** Пояснение на русском — в журнал прогона. */
    note: string;
}

/** Что отправить в прозвон по одному клиенту. */
export interface PozvonSendInput {
    companyId: number;
    /** Основная, которую ведём в прозвон; null — создаём новую. */
    baseDeal: PozvonDeal | null;
    /** Лишние открытые основные — в «Дубль». */
    extraDeals: readonly PozvonDeal[];
}

/**
 * Отправка клиента в прозвон: основная уходит в стадию запуска автодозвона
 * на сотрудника-бота, лишние основные закрываются, пишется след для фильтров.
 *
 * Почему не через `ColdCallV2UseCase.flow`: тот поток всегда создаёт задачу,
 * сделку ХО и строки KPI, а в режиме прозвона не нужно ничего из этого —
 * работу ведёт робот, ставить ему задачу незачем (решение владельца 21.12).
 * Протаскивать через весь поток флаги «ничего не создавать» значило бы
 * трогать живые пути обычного обзвона ради режима одного портала.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonSendWriter {
    private readonly logger = new Logger(PozvonSendWriter.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    /**
     * @param items клиенты пачки (действие `send`)
     * @param stage стадия запуска автодозвона
     * @param botUserId сотрудник-бот, на которого идёт работа; 0 — не менять
     * @param now отметка времени следа (локаль портала)
     */
    async send(
        items: readonly PozvonSendInput[],
        stage: ColdBaseStageTarget,
        botUserId: number,
        now: string,
    ): Promise<PozvonSendOutcome[]> {
        const outcomes: PozvonSendOutcome[] = [];
        for (const item of items) {
            outcomes.push(await this.sendOne(item, stage, botUserId, now));
        }
        return outcomes;
    }

    private async sendOne(
        item: PozvonSendInput,
        stage: ColdBaseStageTarget,
        botUserId: number,
        now: string,
    ): Promise<PozvonSendOutcome> {
        const closed = await this.closeExtras(item.extraDeals);
        const dealId = item.baseDeal
            ? await this.moveBaseDeal(item, stage, botUserId, now)
            : await this.createBaseDeal(item, stage, botUserId, now);
        if (dealId > 0) await this.markCompany(item.companyId, botUserId, now);
        return {
            companyId: item.companyId,
            dealId,
            closed,
            note: this.noteOf(item, dealId, closed),
        };
    }

    /**
     * Существующая основная: стадия прозвона, ответственный-бот и след.
     * Счётчик следа считается от значения В ЭТОЙ сделке, поэтому её
     * приходится прочитать до записи.
     */
    private async moveBaseDeal(
        item: PozvonSendInput,
        stage: ColdBaseStageTarget,
        botUserId: number,
        now: string,
    ): Promise<number> {
        const dealId = Number(item.baseDeal?.dealId ?? 0);
        if (!dealId) return 0;
        try {
            const current = (await this.bitrix.deal.get(dealId)) as unknown as
                | Record<string, unknown>
                | undefined;
            await this.bitrix.deal.update(dealId, {
                CATEGORY_ID: stage.categoryId,
                STAGE_ID: stage.stageId,
                ...(botUserId > 0 ? { ASSIGNED_BY_ID: String(botUserId) } : {}),
                ...pozvonTraceFields(this.portal, 'deal', current ?? null, now),
            });
            return dealId;
        } catch (error) {
            this.logger.error(
                `[pozvon][send] ${this.domain}: сделка ${dealId} не ушла в прозвон ` +
                    `(${getErrorDetails(error).message})`,
                { telegram: true, domain: this.domain, dealId },
            );
            return 0;
        }
    }

    /**
     * Открытой основной у клиента нет — заводим новую сразу в стадии
     * прозвона. Название не задаём: его решают общие настройки названий
     * портала, как у обычного обзвона (на gsr они выключены, и Битрикс
     * ставит «Сделка #N»).
     */
    private async createBaseDeal(
        item: PozvonSendInput,
        stage: ColdBaseStageTarget,
        botUserId: number,
        now: string,
    ): Promise<number> {
        if (!item.companyId) {
            this.logger.warn(
                `[pozvon][send] ${this.domain}: клиент без компании и без открытой основной — пропущен`,
                { domain: this.domain },
            );
            return 0;
        }
        try {
            const created = await this.bitrix.deal.set({
                CATEGORY_ID: stage.categoryId,
                STAGE_ID: stage.stageId,
                COMPANY_ID: String(item.companyId),
                ...(botUserId > 0 ? { ASSIGNED_BY_ID: String(botUserId) } : {}),
                ...pozvonTraceFields(this.portal, 'deal', null, now),
            } as Partial<IBXDeal>);
            const dealId = Number(
                (created as unknown as Record<string, unknown>)?.result ??
                    created ??
                    0,
            );
            return Number.isFinite(dealId) && dealId > 0 ? dealId : 0;
        } catch (error) {
            this.logger.error(
                `[pozvon][send] ${this.domain}: новая основная компании ${item.companyId} не создана ` +
                    `(${getErrorDetails(error).message})`,
                { telegram: true, domain: this.domain },
            );
            return 0;
        }
    }

    /**
     * Лишние открытые основные — в «Дубль» (стадии нет на портале —
     * в «Не состоялась»): иначе у клиента останется несколько основных, а
     * владелец просил «администрировать одну ОП Основная».
     */
    private async closeExtras(
        extraDeals: readonly PozvonDeal[],
    ): Promise<number[]> {
        if (!extraDeals.length) return [];
        const stageId = this.duplicateStageId();
        if (!stageId) {
            this.logger.warn(
                `[pozvon][send] ${this.domain}: ни «Дубль», ни «Не состоялась» не сопоставлены — ` +
                    'лишние основные оставлены как есть',
                { domain: this.domain },
            );
            return [];
        }
        const closed: number[] = [];
        for (const deal of extraDeals) {
            try {
                await this.bitrix.deal.update(deal.dealId, {
                    STAGE_ID: stageId,
                });
                closed.push(deal.dealId);
            } catch (error) {
                this.logger.warn(
                    `[pozvon][send] ${this.domain}: лишняя основная ${deal.dealId} не закрыта ` +
                        `(${getErrorDetails(error).message})`,
                    { domain: this.domain },
                );
            }
        }
        return closed;
    }

    /**
     * Компания клиента: ответственный-бот и след прозвона. На портале права
     * настроены так, что менеджер видит клиента по компании, поэтому
     * компания идёт за ботом вместе со сделкой (решение владельца 21.12).
     */
    private async markCompany(
        companyId: number,
        botUserId: number,
        now: string,
    ): Promise<void> {
        if (!companyId) return;
        try {
            const current = (await this.bitrix.company.get(
                companyId,
            )) as unknown as Record<string, unknown> | undefined;
            const fields = {
                ...(botUserId > 0 ? { ASSIGNED_BY_ID: String(botUserId) } : {}),
                ...pozvonTraceFields(
                    this.portal,
                    'company',
                    current ?? null,
                    now,
                ),
            };
            if (!Object.keys(fields).length) return;
            await this.bitrix.company.update(companyId, fields as never);
        } catch (error) {
            this.logger.warn(
                `[pozvon][send] ${this.domain}: компания ${companyId} не обновлена ` +
                    `(${getErrorDetails(error).message})`,
                { domain: this.domain },
            );
        }
    }

    /**
     * Стадия закрытия дубля: «Дубль», иначе «Не состоялась».
     *
     * `getDuplicateCloseStageCode` отдаёт ГОЛЫЙ `bitrixId` стадии
     * («DUPLICATE»), а `crm.deal.update` ждёт полный адрес с воронкой
     * («C97:DUPLICATE»), — поэтому префикс добавляем здесь. У общей воронки
     * (0) префикса нет.
     */
    private duplicateStageId(): string | null {
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!category) return null;
        const bitrixId = getDuplicateCloseStageCode(category, 'base');
        if (!bitrixId) return null;
        return String(category.bitrixId) === '0'
            ? bitrixId
            : composeStageId(category.bitrixId, bitrixId);
    }

    private noteOf(
        item: PozvonSendInput,
        dealId: number,
        closed: readonly number[],
    ): string {
        const extra = closed.length ? `; в «Дубль»: ${closed.join(', ')}` : '';
        if (!dealId) {
            return `отправка не удалась (компания ${item.companyId})${extra}`;
        }
        return item.baseDeal
            ? `сделка ${dealId} отправлена в прозвон${extra}`
            : `создана новая основная ${dealId} в прозвоне${extra}`;
    }
}
