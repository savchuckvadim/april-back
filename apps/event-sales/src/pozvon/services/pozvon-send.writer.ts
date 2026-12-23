import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { getErrorDetails } from '@/shared';
import { PozvonDeal } from '../lib/pozvon-decision';
import { PozvonStageTarget } from '../lib/pozvon-options';
import { pozvonTraceFields } from '../lib/pozvon-trace';
import { PozvonCompanyWriter } from './pozvon-company.writer';
import { PozvonDuplicateWriter } from './pozvon-duplicate.writer';

/** Итог отправки одного клиента. */
export interface PozvonSendOutcome {
    /** Ключ клиента из разбора (`company:<id>` / `deal:<id>`). */
    key: string;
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
    key: string;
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
 * Своя запись, а не поток холодного обзвона: тот всегда создаёт задачу,
 * сделку ХО и строки KPI, а в режиме прозвона не нужно ничего из этого —
 * работу ведёт робот (решение владельца 21.12).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonSendWriter {
    private readonly logger = new Logger(PozvonSendWriter.name);
    private readonly duplicates: PozvonDuplicateWriter;
    private readonly companies: PozvonCompanyWriter;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {
        this.duplicates = new PozvonDuplicateWriter(bitrix, portal, domain);
        this.companies = new PozvonCompanyWriter(bitrix, portal, domain);
    }

    /**
     * @param items клиенты пачки (действие `send`)
     * @param stage стадия запуска автодозвона
     * @param botUserId сотрудник-бот, на которого идёт работа; 0 — не менять
     * @param now отметка времени следа (локаль портала)
     */
    async send(
        items: readonly PozvonSendInput[],
        stage: PozvonStageTarget,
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
        stage: PozvonStageTarget,
        botUserId: number,
        now: string,
    ): Promise<PozvonSendOutcome> {
        const closed = await this.duplicates.close(item.extraDeals);
        const dealId = item.baseDeal
            ? await this.moveBaseDeal(item, stage, botUserId, now)
            : await this.createBaseDeal(item, stage, botUserId, now);
        if (dealId > 0)
            await this.companies.mark(item.companyId, botUserId, now);
        const outcome: PozvonSendOutcome = {
            key: item.key,
            companyId: item.companyId,
            dealId,
            closed,
            note: this.noteOf(item, dealId, closed),
        };
        this.logger.log(
            `[pozvon][отправка] ${this.domain} ${item.key}: ${outcome.note}`,
            { domain: this.domain, companyId: item.companyId, dealId },
        );
        return outcome;
    }

    /**
     * Существующая основная: стадия прозвона, ответственный-бот и след.
     * Счётчик следа считается от значения В ЭТОЙ сделке, поэтому её
     * приходится прочитать до записи.
     */
    private async moveBaseDeal(
        item: PozvonSendInput,
        stage: PozvonStageTarget,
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
                `[pozvon][отправка] ${this.domain}: сделка ${dealId} не ушла в прозвон ` +
                    `(${getErrorDetails(error).message})`,
                { telegram: true, domain: this.domain, dealId },
            );
            return 0;
        }
    }

    /**
     * Открытой основной у клиента нет — заводим новую сразу в стадии
     * прозвона. Название не задаём: на gsr названия по клиенту выключены
     * (`base_deal_title_assign`), и Битрикс ставит «Сделка #N».
     */
    private async createBaseDeal(
        item: PozvonSendInput,
        stage: PozvonStageTarget,
        botUserId: number,
        now: string,
    ): Promise<number> {
        if (!item.companyId) {
            this.logger.warn(
                `[pozvon][отправка] ${this.domain}: клиент без компании и без открытой основной — пропущен`,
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
                `[pozvon][отправка] ${this.domain}: новая основная компании ${item.companyId} не создана ` +
                    `(${getErrorDetails(error).message})`,
                {
                    telegram: true,
                    domain: this.domain,
                    companyId: item.companyId,
                },
            );
            return 0;
        }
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
