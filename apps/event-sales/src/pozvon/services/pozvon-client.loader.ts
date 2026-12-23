import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { PozvonDeal, toPozvonDeal } from '../lib/pozvon-decision';
import { PozvonOptions } from '../lib/pozvon-options';
import { PozvonClient } from '../lib/pozvon-plan';
import { PozvonTarget, pozvonTargetKey } from '../lib/pozvon-targets';

/** Поля сделки, по которым прозвон принимает решения. */
const POZVON_DEAL_SELECT = [
    'ID',
    'STAGE_ID',
    'ASSIGNED_BY_ID',
    'COMPANY_ID',
    'CATEGORY_ID',
    'CLOSED',
] as const;

/** Клиенты прогона и то, как к ним пришли цели запуска. */
export interface PozvonLoadedClients {
    clients: PozvonClient[];
    /** Ключ цели → ключ клиента: запуск по сделке ведёт к её компании. */
    clientKeyOf: Map<string, string>;
    /** Цели, которые прозвон не трогает, с причиной — в журнал. */
    ignored: { targetKey: string; reason: string }[];
}

/**
 * Чтение клиентов прозвона из Битрикса. Ничего не пишет.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonClientLoader {
    private readonly logger = new Logger(PozvonClientLoader.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
    ) {}

    /**
     * Цели «перезапустить всех»: клиенты, у которых есть сделка в стадии
     * прозвона или в промежуточной («Дозвон»). Читаем ТОЛЬКО эти стадии, а
     * не всю воронку: на gsr в воронке тысячи сделок.
     *
     * Двумя чтениями, а не одним фильтром-массивом: `deal.all` принимает
     * `Partial<IBXDeal>`, где STAGE_ID — строка, и массив прошёл бы только
     * через приведение типа. Заодно в журнале видно, сколько из какой стадии.
     */
    async restartAllTargets(options: PozvonOptions): Promise<PozvonTarget[]> {
        if (!options.stage) return [];
        const categoryId = this.requireCategoryId();
        const stageIds = [
            options.stage.stageId,
            ...(options.restartStage ? [options.restartStage.stageId] : []),
        ];
        const rows: IBXDeal[] = [];
        for (const stageId of stageIds) {
            const part = await this.bitrix.deal.all(
                { CATEGORY_ID: categoryId, STAGE_ID: stageId, CLOSED: 'N' },
                ['ID', 'COMPANY_ID'],
            );
            this.logger.log(
                `[pozvon][пачка] ${this.domain}: стадия ${stageId} — сделок ${part.length}`,
                { domain: this.domain },
            );
            rows.push(...part);
        }
        const companyIds = new Set<number>();
        const dealIds: number[] = [];
        for (const row of rows) {
            const companyId = Number(row.COMPANY_ID ?? 0);
            if (companyId > 0) companyIds.add(companyId);
            else dealIds.push(Number(row.ID));
        }
        this.logger.log(
            `[pozvon][пачка] ${this.domain}: сделок ${rows.length}, компаний ${companyIds.size}, ` +
                `сделок без компании ${dealIds.length}`,
            { domain: this.domain },
        );
        return [
            ...[...companyIds].map(companyId => ({ companyId })),
            ...dealIds.map(dealId => ({ dealId })),
        ];
    }

    /**
     * Клиенты по целям запуска. Цель-сделка ведёт к своей компании, и
     * решение принимается по ВСЕМ открытым основным компании — иначе дубли
     * остались бы незамеченными.
     *
     * Сделка без компании берётся, только если она открыта и стоит в «ОП
     * Основная»: до 23.12.2026 брали любую — сделку «Продаж» прозвон увёл
     * бы в свою стадию.
     */
    async load(targets: readonly PozvonTarget[]): Promise<PozvonLoadedClients> {
        const categoryId = this.requireCategoryId();
        const clientKeyOf = new Map<string, string>();
        const ignored: { targetKey: string; reason: string }[] = [];
        const dealOnly: PozvonClient[] = [];
        const companyIds = new Set<number>();

        for (const target of targets) {
            const companyId = Number(target.companyId ?? 0);
            if (companyId > 0) {
                companyIds.add(companyId);
                clientKeyOf.set(
                    pozvonTargetKey(target),
                    `company:${companyId}`,
                );
            }
        }
        const dealTargets = targets.filter(
            target =>
                !(Number(target.companyId ?? 0) > 0) &&
                Number(target.dealId ?? 0) > 0,
        );
        const deals = await this.readDeals(
            dealTargets.map(target => Number(target.dealId)),
        );
        for (const target of dealTargets) {
            const key = pozvonTargetKey(target);
            const deal = deals.get(Number(target.dealId));
            if (!deal) {
                ignored.push({ targetKey: key, reason: 'сделка не найдена' });
                continue;
            }
            const companyId = Number(deal.COMPANY_ID ?? 0);
            if (companyId > 0) {
                companyIds.add(companyId);
                clientKeyOf.set(key, `company:${companyId}`);
                continue;
            }
            if (
                String(deal.CATEGORY_ID ?? '') !== categoryId ||
                deal.CLOSED === 'Y'
            ) {
                ignored.push({
                    targetKey: key,
                    reason: 'сделка без компании не из «ОП Основная» или закрыта — прозвон её не трогает',
                });
                continue;
            }
            clientKeyOf.set(key, key);
            dealOnly.push({
                key,
                companyId: 0,
                openBaseDeals: [toPozvonDeal(deal)],
            });
        }

        const byCompany = await this.openBaseDealsOf(categoryId, [
            ...companyIds,
        ]);
        const clients: PozvonClient[] = [
            ...[...companyIds].map(companyId => ({
                key: `company:${companyId}`,
                companyId,
                openBaseDeals: byCompany.get(companyId) ?? [],
            })),
            ...dealOnly,
        ];
        return { clients, clientKeyOf, ignored };
    }

    /** Сделки целей по id (одним чтением). */
    private async readDeals(
        dealIds: readonly number[],
    ): Promise<Map<number, IBXDeal>> {
        if (!dealIds.length) return new Map();
        const rows = await this.bitrix.deal.all(
            { '=ID': [...dealIds] } as never,
            [...POZVON_DEAL_SELECT],
        );
        return new Map(rows.map(row => [Number(row.ID), row]));
    }

    /**
     * Открытые основные компаний одним чтением. Компании без основных в
     * итоге тоже есть (пустым списком): по ним прозвон заводит новую.
     */
    private async openBaseDealsOf(
        categoryId: string,
        companyIds: readonly number[],
    ): Promise<Map<number, PozvonDeal[]>> {
        const byCompany = new Map<number, PozvonDeal[]>();
        if (!companyIds.length) return byCompany;
        const rows = await this.bitrix.deal.all(
            {
                CATEGORY_ID: categoryId,
                CLOSED: 'N',
                // '=' — точное совпадение по списку id: так же читает
                // сделки клиента сборщик связей холодного старта.
                '=COMPANY_ID': [...companyIds],
            } as never,
            [...POZVON_DEAL_SELECT],
        );
        for (const row of rows) {
            const companyId = Number(row.COMPANY_ID ?? 0);
            const list = byCompany.get(companyId) ?? [];
            list.push(toPozvonDeal(row));
            byCompany.set(companyId, list);
        }
        return byCompany;
    }

    /** Воронки нет на портале — ошибка конфигурации, а не пустая пачка. */
    private requireCategoryId(): string {
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        if (!category) {
            throw new Error(
                'Воронка «ОП Основная» (sales_base) не настроена на портале — прозвон не запускается',
            );
        }
        return String(category.bitrixId);
    }
}
