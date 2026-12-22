import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { PozvonActionCode, PozvonPlanRowDto } from '../../dto/pozvon.dto';
import {
    ColdPozvonOptions,
    decidePozvonAction,
    extraBaseDeals,
    pickPozvonBaseDeal,
    PozvonDeal,
    toPozvonDeal,
} from '../../lib/cold-pozvon';

/** Поля сделки, по которым прозвон принимает решения. */
const POZVON_DEAL_SELECT = [
    'ID',
    'STAGE_ID',
    'ASSIGNED_BY_ID',
    'COMPANY_ID',
] as const;

/** Клиент прогона: его открытые основные сделки. */
export interface PozvonClient {
    companyId: number;
    openBaseDeals: PozvonDeal[];
}

/** Разбор одного клиента: что делаем и с какими сделками. */
export interface PozvonPlanItem {
    companyId: number;
    action: PozvonActionCode;
    /** Основная, которую ведём в прозвон; null — открытой нет. */
    baseDeal: PozvonDeal | null;
    /** Лишние открытые основные — в «Дубль». */
    extraDeals: PozvonDeal[];
    note: string;
}

/** Итог разбора пачки. */
export interface PozvonPlan {
    items: PozvonPlanItem[];
    toSend: number;
    toRestart: number;
    skipped: number;
}

/**
 * Разбор прозвона — ПЕРВЫЙ шаг прогона: кого отправляем, кого
 * перезапускаем, кого не трогаем. Ничего не пишет.
 *
 * Зачем отдельным шагом: владелец запускает прозвон сотнями и просил
 * «рационально работать с дублями — можно сначала проанализировать». Разбор
 * считается и в боевом прогоне: по нему пишется журнал, и по нему же видно,
 * что пачка собралась не так, ДО первой записи в Битрикс.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonPlanService {
    private readonly logger = new Logger(PozvonPlanService.name);

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /**
     * Клиенты пачки: либо один (по компании или сделке), либо все, кто
     * стоит в стадии прозвона.
     *
     * Для пачки читаем ТОЛЬКО стадию прозвона, а не всю воронку: на gsr в
     * воронке тысячи сделок, а в прозвоне — полторы сотни.
     */
    async loadClients(
        options: ColdPozvonOptions,
        target: { companyId?: number; dealId?: number },
    ): Promise<PozvonClient[]> {
        const categoryId = this.requireCategoryId();
        if (target.companyId || target.dealId) {
            return this.loadOneClient(categoryId, target);
        }
        if (!options.stage) return [];
        // Пачка берёт стадию прозвона И промежуточную («Дозвон»): там робот
        // дозвонился, но клиента могли не взять неделями — владелец просил
        // перезапускать и их (22.12.2026).
        //
        // Двумя чтениями, а не одним фильтром-массивом: `deal.all` принимает
        // `Partial<IBXDeal>`, где STAGE_ID — строка, и массив прошёл бы только
        // через приведение типа (в проекте запрещено). Заодно в журнале
        // видно, сколько сделок пришло из каждой стадии.
        const stageIds = [
            options.stage.stageId,
            ...(options.restartStage ? [options.restartStage.stageId] : []),
        ];
        const rows: IBXDeal[] = [];
        for (const stageId of stageIds) {
            const part = await this.bitrix.deal.all(
                {
                    CATEGORY_ID: categoryId,
                    STAGE_ID: stageId,
                    CLOSED: 'N',
                },
                [...POZVON_DEAL_SELECT],
            );
            this.logger.log(
                `[pozvon] стадия ${stageId}: сделок ${part.length}`,
            );
            rows.push(...part);
        }
        const companyIds = [
            ...new Set(rows.map(row => Number(row.COMPANY_ID ?? 0))),
        ];
        this.logger.log(
            `[pozvon] пачка по стадиям ${stageIds.join(', ')}: ` +
                `сделок ${rows.length}, компаний ${companyIds.length}`,
        );
        // По каждой компании читаем ВСЕ её открытые основные: в пачку
        // попала одна сделка клиента, а решение принимается по всем — иначе
        // лишние дубли остались бы незамеченными.
        return this.loadByCompanies(categoryId, companyIds, rows);
    }

    /** Разбор пачки: действие и сделки по каждому клиенту. */
    plan(
        clients: readonly PozvonClient[],
        options: ColdPozvonOptions,
    ): PozvonPlan {
        const stageId = options.stage?.stageId ?? '';
        const items = clients.map(client => {
            const action = decidePozvonAction({
                openBaseDeals: client.openBaseDeals,
                pozvonStageId: stageId,
                skipStages: options.skipStages,
                restartStageId: options.restartStage?.stageId,
            });
            const baseDeal = pickPozvonBaseDeal(client.openBaseDeals);
            const extraDeals =
                action === 'skip'
                    ? []
                    : extraBaseDeals(
                          client.openBaseDeals,
                          baseDeal?.dealId ?? null,
                      );
            return {
                companyId: client.companyId,
                action,
                baseDeal,
                extraDeals,
                note: this.noteOf(action, baseDeal, extraDeals),
            };
        });
        return {
            items,
            toSend: items.filter(item => item.action === 'send').length,
            toRestart: items.filter(item => item.action === 'restart').length,
            skipped: items.filter(item => item.action === 'skip').length,
        };
    }

    /** Строки разбора для ответа ручки и журнала. */
    static toRows(items: readonly PozvonPlanItem[]): PozvonPlanRowDto[] {
        return items.map(item => ({
            companyId: item.companyId,
            baseDealId: item.baseDeal?.dealId ?? 0,
            action: item.action,
            extraDealIds: item.extraDeals.map(deal => deal.dealId),
            note: item.note,
        }));
    }

    /** Пояснение на русском — его читает владелец в журнале прогона. */
    private noteOf(
        action: PozvonActionCode,
        baseDeal: PozvonDeal | null,
        extraDeals: readonly PozvonDeal[],
    ): string {
        const extra = extraDeals.length
            ? `; лишние основные в «Дубль»: ${extraDeals.map(d => d.dealId).join(', ')}`
            : '';
        if (action === 'skip') {
            return 'пропущен: стадия клиента в исключениях прозвона';
        }
        if (action === 'restart') {
            return `перезапуск робота автодозвона по сделке ${baseDeal?.dealId ?? 0}${extra}`;
        }
        return baseDeal
            ? `отправка в прозвон: сделка ${baseDeal.dealId}${extra}`
            : `отправка в прозвон: открытой основной нет, будет создана новая${extra}`;
    }

    /** Один клиент: по компании или по сделке из запроса. */
    private async loadOneClient(
        categoryId: string,
        target: { companyId?: number; dealId?: number },
    ): Promise<PozvonClient[]> {
        let companyId = Number(target.companyId ?? 0);
        if (!companyId && target.dealId) {
            const deal = await this.bitrix.deal.get(Number(target.dealId));
            companyId = Number(
                (deal as unknown as Record<string, unknown>)?.COMPANY_ID ?? 0,
            );
        }
        if (!companyId) {
            // Клиент без компании: работаем ровно по этой сделке.
            if (!target.dealId) return [];
            const deal = await this.bitrix.deal.get(Number(target.dealId));
            return [
                {
                    companyId: 0,
                    openBaseDeals: [toPozvonDeal(deal as unknown as IBXDeal)],
                },
            ];
        }
        const [client] = await this.loadByCompanies(
            categoryId,
            [companyId],
            [],
        );
        return client ? [client] : [{ companyId, openBaseDeals: [] }];
    }

    /**
     * Открытые основные указанных компаний. Компании без основных в итог
     * тоже попадают: по ним прозвон заводит новую сделку.
     */
    private async loadByCompanies(
        categoryId: string,
        companyIds: readonly number[],
        known: readonly IBXDeal[],
    ): Promise<PozvonClient[]> {
        const byCompany = new Map<number, PozvonDeal[]>();
        for (const id of companyIds) byCompany.set(id, []);
        const real = companyIds.filter(id => id > 0);
        if (real.length) {
            const rows = await this.bitrix.deal.all(
                {
                    CATEGORY_ID: categoryId,
                    CLOSED: 'N',
                    // '=' — точное совпадение по списку id: так же читает
                    // сделки клиента сборщик связей холодного старта.
                    '=COMPANY_ID': real,
                } as never,
                [...POZVON_DEAL_SELECT],
            );
            for (const row of rows) {
                const companyId = Number(row.COMPANY_ID ?? 0);
                const list = byCompany.get(companyId);
                if (list) list.push(toPozvonDeal(row));
            }
        }
        // Клиент без компании: его сделка в общий запрос не попадает.
        for (const row of known) {
            if (Number(row.COMPANY_ID ?? 0) > 0) continue;
            const list = byCompany.get(0) ?? [];
            list.push(toPozvonDeal(row));
            byCompany.set(0, list);
        }
        return [...byCompany.entries()].map(([companyId, openBaseDeals]) => ({
            companyId,
            openBaseDeals,
        }));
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
