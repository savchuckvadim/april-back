import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import { EBXTaskStatus } from '@/modules/bitrix/domain/tasks/task';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { dealLinkKey } from '../../cold-hook-v2/lib/deal-link-fields';
import { PortalDealColdCategoryService } from '../../cold-hook-v2/services/enities/deal/portal-deal-cold-category.service';
import { PozvonTailOwners, toBitrixId } from '../lib/pozvon-tail-owners';
import { PozvonSmartSpec } from '../lib/pozvon-tail-smarts';
import {
    emptyTails,
    PozvonTailClient,
    PozvonTails,
    tailsSummary,
} from '../lib/pozvon-tails';

type Row = Record<string, unknown>;

/** Задач в ответе одной команды пакета — страница Битрикса. */
const TASK_PAGE = 50;
const TASK_CMD = 'pozvon_tail_tasks_';
const TASK_SELECT = ['ID', 'RESPONSIBLE_ID', 'STATUS'];

/**
 * Чтение хвостов прозвона СРАЗУ по всем клиентам прогона. Ничего не пишет.
 *
 * Правила «что считать открытой работой» — холодного обзвона
 * (`ColdRelationsCollectorV2Service`): те же воронки и стадии, та же группа
 * задач, те же поля связи смартов. Сам сборщик ХО не зовём: он читает по
 * одному клиенту (4–5 запросов), а прозвон запускают сотнями — здесь те же
 * данные собираются пакетами на всю пачку.
 *
 * Любой сбой чтения — исключение: закрывать вслепую или запускать робота,
 * оставив хвосты, нельзя. Окно не пишется, метка «поставлен в очередь»
 * остаётся, запуск дошлёт подстраховка.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonTailsLoader {
    private readonly logger = new Logger(PozvonTailsLoader.name);
    private readonly categories: PortalDealColdCategoryService;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
        private readonly smarts: readonly PozvonSmartSpec[],
    ) {
        this.categories = new PortalDealColdCategoryService(portal);
    }

    /** Хвосты по ключу клиента; у клиента без хвостов — пустой набор. */
    async load(
        clients: readonly PozvonTailClient[],
    ): Promise<Map<string, PozvonTails>> {
        const tails = new Map<string, PozvonTails>(
            clients.map(client => [client.key, emptyTails()]),
        );
        if (!clients.length) return tails;
        const owners = new PozvonTailOwners(clients);
        await this.loadDeals(clients, owners, tails);
        await this.loadTasks(clients, tails);
        await this.loadElements(owners, tails);
        const total: PozvonTails = {
            deals: [...tails.values()].flatMap(item => item.deals),
            tasks: [...tails.values()].flatMap(item => item.tasks),
            elements: [...tails.values()].flatMap(item => item.elements),
        };
        this.logger.log(
            `[pozvon][хвосты] ${this.domain}: клиентов ${clients.length}, ` +
                `найдено: ${tailsSummary(total) || 'ничего'}`,
            { domain: this.domain },
        );
        return tails;
    }

    /**
     * Сделки-спутники. У клиента с компанией — по компании, без компании —
     * по ссылке спутника на основную (`to_base_sales`). Два чтения: рабочие
     * стадии нашей модели и все незакрытые — стадий вне модели («Прозвон»
     * Манго) список стадий не найдёт. Открыта ли сделка, решает общее с ХО
     * правило.
     */
    private async loadDeals(
        clients: readonly PozvonTailClient[],
        owners: PozvonTailOwners,
        tails: Map<string, PozvonTails>,
    ): Promise<void> {
        const categoryIds = this.satelliteCategoryIds();
        if (!categoryIds.length) return;
        const linkKey = dealLinkKey(this.portal, 'to_base_sales');
        const companyIds = clients
            .map(client => client.companyId)
            .filter(id => id > 0);
        const lonelyDealIds = clients
            .filter(client => !client.companyId)
            .flatMap(client => client.baseDealIds);
        const scopes: Row[] = [
            ...(companyIds.length ? [{ '=COMPANY_ID': companyIds }] : []),
            ...(lonelyDealIds.length ? [{ [linkKey]: lonelyDealIds }] : []),
        ];
        const isOpen = this.categories.openForColdStartMatcher();
        const seen = new Set<number>();
        for (const scope of scopes) {
            for (const state of this.openStates(categoryIds)) {
                const rows = await this.bitrix.deal.all(
                    { ...scope, ...state } as Partial<IBXDeal>,
                    [
                        'ID',
                        'STAGE_ID',
                        'CATEGORY_ID',
                        'CLOSED',
                        'COMPANY_ID',
                        'ASSIGNED_BY_ID',
                        linkKey,
                    ],
                );
                for (const deal of rows) {
                    const dealId = Number(deal.ID);
                    if (seen.has(dealId) || !isOpen(deal)) continue;
                    const key =
                        owners.ofCompany(deal.COMPANY_ID) ??
                        owners.ofDeal((deal as unknown as Row)[linkKey]);
                    if (!key) continue;
                    seen.add(dealId);
                    owners.addDeal(dealId, key);
                    tails.get(key)?.deals.push({
                        dealId,
                        categoryId: String(deal.CATEGORY_ID ?? ''),
                        responsibleId: toBitrixId(deal.ASSIGNED_BY_ID),
                    });
                }
            }
        }
    }

    /**
     * Открытые задачи группы обзвона: по компании, её основным и спутникам —
     * командой на привязку, пакетами по 50. Страница пришла полной — у
     * клиента задач больше 50, остальные дочитываются отдельно.
     */
    private async loadTasks(
        clients: readonly PozvonTailClient[],
        tails: Map<string, PozvonTails>,
    ): Promise<void> {
        const keyOf = new Map<string, string>();
        for (const client of clients) {
            const satellites = tails.get(client.key)?.deals ?? [];
            const bindings = [
                ...(client.companyId ? [`CO_${client.companyId}`] : []),
                ...client.baseDealIds.map(id => `D_${id}`),
                ...satellites.map(deal => `D_${deal.dealId}`),
            ];
            for (const binding of bindings) {
                keyOf.set(binding, client.key);
                this.bitrix.batch.task.getList(
                    `${TASK_CMD}${binding}`,
                    this.openTasksFilter(binding),
                    TASK_SELECT,
                );
            }
        }
        if (!keyOf.size) return;
        const seen = new Set<number>();
        for (const [cmd, value] of await this.sendTaskReads()) {
            const binding = cmd.slice(TASK_CMD.length);
            const found = tails.get(keyOf.get(binding) ?? '');
            if (!found) continue;
            let rows = taskRows(value);
            if (rows.length >= TASK_PAGE) {
                const { tasks } = await this.bitrix.task.getAll(
                    this.openTasksFilter(binding),
                    TASK_SELECT,
                );
                rows = taskRows(tasks);
            }
            for (const row of rows) {
                const taskId = toBitrixId(row['id'] ?? row['ID']);
                if (!taskId || seen.has(taskId)) continue;
                seen.add(taskId);
                found.tasks.push({
                    taskId,
                    responsibleId: toBitrixId(
                        row['responsibleId'] ?? row['RESPONSIBLE_ID'],
                    ),
                });
            }
        }
    }

    private openTasksFilter(binding: string): Row {
        const groupId = this.portal.getSalesTaskGroupId();
        return {
            UF_CRM_TASK: [binding],
            '!STATUS': EBXTaskStatus.COMPLETED,
            ...(groupId ? { GROUP_ID: groupId } : {}),
        };
    }

    /** Ответы команд чтения задач; отказ любой из них — исключение. */
    private async sendTaskReads(): Promise<[string, unknown][]> {
        const answers: [string, unknown][] = [];
        for (const response of await this.bitrix.api.callBatchWithConcurrency(
            1,
            { strict: true },
        )) {
            if (!Array.isArray(response.result_error)) {
                for (const [cmd, error] of Object.entries(
                    response.result_error,
                )) {
                    throw new Error(
                        `Задачи клиентов прозвона не прочитаны (${cmd}: ${error.error_description || error.error})`,
                    );
                }
            }
            answers.push(...Object.entries((response.result ?? {}) as Row));
        }
        return answers;
    }

    /**
     * Открытые элементы смартов. Читаем все открытые и сопоставляем с
     * клиентами У СЕБЯ: фильтр `crm.item.list` по полю-ссылке ненадёжен
     * (правило zpr/pres-lookup), а список один на весь прогон.
     */
    private async loadElements(
        owners: PozvonTailOwners,
        tails: Map<string, PozvonTails>,
    ): Promise<void> {
        for (const spec of this.smarts) {
            if (!spec.openStageIds.length) continue;
            const { companyKey, dealKeys } = spec;
            const rows = (await this.bitrix.item.listAll(
                String(spec.entityTypeId),
                { stageId: spec.openStageIds } as never,
                [
                    'id',
                    'stageId',
                    'assignedById',
                    ...(companyKey ? [companyKey] : []),
                    ...dealKeys,
                ],
            )) as unknown as Row[];
            for (const row of rows) {
                const itemId = toBitrixId(row['id']);
                const key =
                    (companyKey
                        ? owners.ofCompany(row[companyKey])
                        : undefined) ??
                    dealKeys
                        .map(dealKey => owners.ofDeal(row[dealKey]))
                        .find(found => found !== undefined);
                if (!itemId || !key) continue;
                tails.get(key)?.elements.push({
                    smart: spec.smart,
                    itemId,
                    responsibleId: toBitrixId(row['assignedById']),
                });
            }
        }
    }

    /** Воронки спутников: все воронки холодного старта, кроме основной. */
    private satelliteCategoryIds(): string[] {
        return Object.entries(this.categories.getTargetPDealCategories())
            .filter(
                ([code]) => code !== String(PbxDealCategoryCodeEnum.sales_base),
            )
            .map(([, category]) => String(category.bitrixId));
    }

    private openStates(categoryIds: readonly string[]): Row[] {
        const stages = this.categories
            .getTargetDealStagesForClosePreCold()
            .filter(stage =>
                categoryIds.some(id => stage.startsWith(`C${id}:`)),
            );
        return [
            ...(stages.length ? [{ '=STAGE_ID': stages }] : []),
            { CATEGORY_ID: [...categoryIds], CLOSED: 'N' },
        ];
    }
}

/** Ответ `tasks.task.list` в пакете: `{ tasks: [...] }`. */
const taskRows = (value: unknown): Row[] => {
    const list = (value as { tasks?: unknown } | null)?.tasks ?? value;
    return Array.isArray(list)
        ? list.filter((row): row is Row => !!row && typeof row === 'object')
        : [];
};
