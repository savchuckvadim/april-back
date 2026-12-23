import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PozvonDeal } from '../lib/pozvon-decision';
import { PozvonStageTarget } from '../lib/pozvon-options';
import {
    POZVON_FIELD_CODES,
    pozvonFieldKey,
    pozvonTraceFields,
} from '../lib/pozvon-trace';
import { PozvonCompanyWriter } from './pozvon-company.writer';
import { PozvonDealCreator } from './pozvon-deal.creator';
import { PozvonDuplicateWriter } from './pozvon-duplicate.writer';
import { PozvonFields, PozvonVerifiedWriter } from './pozvon-verified.writer';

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
 * Отправка клиентов в прозвон: основная уходит в стадию запуска автодозвона
 * на сотрудника-бота, лишние основные закрываются, пишется след.
 *
 * Пакетами на всех клиентов сразу, с проверкой чтением: дубли → перевод
 * основных → новые сделки → компании. Раньше было 4–5 одиночных запросов
 * на клиента, и сотни запусков из БП шли минутами.
 *
 * Своя запись, а не поток холодного обзвона: тот всегда создаёт задачу,
 * сделку ХО и строки KPI, а в прозвоне не нужно ничего из этого — работу
 * ведёт робот (решение владельца 21.12).
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonSendWriter {
    private readonly logger = new Logger(PozvonSendWriter.name);
    private readonly writer: PozvonVerifiedWriter;
    private readonly creator: PozvonDealCreator;
    private readonly duplicates: PozvonDuplicateWriter;
    private readonly companies: PozvonCompanyWriter;

    constructor(
        bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {
        this.writer = new PozvonVerifiedWriter(bitrix, domain);
        this.creator = new PozvonDealCreator(bitrix, domain);
        this.duplicates = new PozvonDuplicateWriter(bitrix, portal, domain);
        this.companies = new PozvonCompanyWriter(bitrix, portal, domain);
    }

    /**
     * @param items клиенты (действие `send`)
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
        if (!items.length) return [];
        const closed = new Set(
            await this.duplicates.close(items.flatMap(item => item.extraDeals)),
        );
        const moved = await this.moveBaseDeals(items, stage, botUserId, now);
        const created = await this.createBaseDeals(
            items,
            stage,
            botUserId,
            now,
        );
        const dealOf = (item: PozvonSendInput): number =>
            item.baseDeal
                ? moved.has(item.baseDeal.dealId)
                    ? item.baseDeal.dealId
                    : 0
                : (created.get(item.key) ?? 0);
        await this.companies.markAll(
            items.filter(item => dealOf(item) > 0).map(item => item.companyId),
            botUserId,
            now,
        );

        const outcomes = items.map(item => {
            const dealId = dealOf(item);
            const itemClosed = item.extraDeals
                .map(deal => deal.dealId)
                .filter(id => closed.has(id));
            return {
                key: item.key,
                companyId: item.companyId,
                dealId,
                closed: itemClosed,
                note: this.noteOf(item, dealId, itemClosed),
            };
        });
        for (const outcome of outcomes) {
            this.logger.log(
                `[pozvon][отправка] ${this.domain} ${outcome.key}: ${outcome.note}`,
                {
                    domain: this.domain,
                    companyId: outcome.companyId,
                    dealId: outcome.dealId,
                },
            );
        }
        const failed = outcomes.filter(outcome => outcome.dealId === 0);
        if (failed.length) {
            this.logger.error(
                `[pozvon][отправка] ${this.domain}: не ушли в прозвон — ` +
                    `${failed.map(outcome => outcome.key).join(', ')}`,
                { telegram: true, domain: this.domain },
            );
        }
        return outcomes;
    }

    /**
     * Существующие основные: стадия прозвона, бот и след. Счётчик — от
     * значения В ЭТОЙ сделке: одно чтение на 50 сделок до записи. Не
     * прочиталось — счётчик не пишем, чтобы не сбросить его в 1.
     */
    private async moveBaseDeals(
        items: readonly PozvonSendInput[],
        stage: PozvonStageTarget,
        botUserId: number,
        now: string,
    ): Promise<Set<number>> {
        const ids = items
            .map(item => Number(item.baseDeal?.dealId ?? 0))
            .filter(id => id > 0);
        if (!ids.length) return new Set();
        const countKey = pozvonFieldKey(
            this.portal,
            'deal',
            POZVON_FIELD_CODES.count,
        );
        const current = countKey
            ? await this.writer.read('deal', ids, [countKey])
            : null;
        const result = await this.writer.update(
            'deal',
            ids.map(id => {
                const fields: PozvonFields = {
                    CATEGORY_ID: stage.categoryId,
                    STAGE_ID: stage.stageId,
                    ...(botUserId > 0
                        ? { ASSIGNED_BY_ID: String(botUserId) }
                        : {}),
                    ...pozvonTraceFields(
                        this.portal,
                        'deal',
                        current?.get(id) ?? null,
                        now,
                    ),
                };
                if (countKey && current === null) delete fields[countKey];
                return { id, fields };
            }),
            {
                verify: [
                    'STAGE_ID',
                    'ASSIGNED_BY_ID',
                    ...(countKey ? [countKey] : []),
                ],
                label: 'отправка, перевод основных',
            },
        );
        return new Set(result.ok);
    }

    /**
     * Открытой основной нет — заводим новую сразу в стадии прозвона.
     * Название не задаём: на gsr названия по клиенту выключены
     * (`base_deal_title_assign`), и Битрикс ставит «Сделка #N». Клиент без
     * компании и без основной пропускается — привязать новую не к чему.
     */
    private async createBaseDeals(
        items: readonly PozvonSendInput[],
        stage: PozvonStageTarget,
        botUserId: number,
        now: string,
    ): Promise<Map<string, number>> {
        const fresh = items.filter(item => !item.baseDeal);
        for (const item of fresh.filter(entry => !entry.companyId)) {
            this.logger.warn(
                `[pozvon][отправка] ${this.domain} ${item.key}: клиент без компании и без открытой основной — пропущен`,
                { domain: this.domain },
            );
        }
        return this.creator.createDeals(
            fresh
                .filter(item => item.companyId > 0)
                .map(item => ({
                    key: item.key,
                    fields: {
                        CATEGORY_ID: stage.categoryId,
                        STAGE_ID: stage.stageId,
                        COMPANY_ID: String(item.companyId),
                        ...(botUserId > 0
                            ? { ASSIGNED_BY_ID: String(botUserId) }
                            : {}),
                        ...pozvonTraceFields(this.portal, 'deal', null, now),
                    },
                })),
            'отправка, новые основные',
        );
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
