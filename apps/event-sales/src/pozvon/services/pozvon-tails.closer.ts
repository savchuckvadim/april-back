import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { EBXTaskStatus } from '@/modules/bitrix/domain/tasks/task';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PortalDealColdCategoryService } from '../../cold-hook-v2/services/enities/deal/portal-deal-cold-category.service';
import { clearedDealPlanDates } from '../../cold-hook-v2/services/relations/cold-relations-closer.service';
import { PozvonSmartSpec } from '../lib/pozvon-tail-smarts';
import {
    hasTails,
    PozvonTailDeal,
    PozvonTails,
    tailElementTitle,
} from '../lib/pozvon-tails';
import { PozvonIdBatch } from './pozvon-id-batch';
import {
    PozvonUpdateCommand,
    PozvonVerifiedWriter,
} from './pozvon-verified.writer';

type Row = Record<string, unknown>;

/**
 * Закрытие хвостов прозвона — ДО перевода основной сделки в прозвон.
 *
 * Порядок: задачи → сделки-спутники → элементы смартов. Задачи первыми:
 * сделка в финале сама закрывает свои дела, и завершение задачи после неё
 * ответило бы ошибкой. Стадии закрытия и очистка дат планов — как у
 * холодного обзвона с `force`.
 *
 * Пакетами с проверкой чтением: ошибка базы в одной команде откатывает
 * весь пакет, а Битрикс отвечает успехом (17.12.2026). Что не закрылось —
 * ещё раз по одной; не вышло и так — тревога в Telegram, но робота это не
 * держит: незакрытая задача мешает меньше, чем незапущенный звонок.
 *
 * НЕ `@Injectable`: инстанс Битрикса приходит параметром на один прогон
 * портала (CLAUDE.md — иначе гонка между порталами).
 */
export class PozvonTailsCloser {
    private readonly logger = new Logger(PozvonTailsCloser.name);
    private readonly batch: PozvonIdBatch;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
        private readonly domain: string,
        private readonly smarts: readonly PozvonSmartSpec[],
    ) {
        this.batch = new PozvonIdBatch(bitrix, domain);
    }

    /** Возвращает по ключу клиента то, что ДЕЙСТВИТЕЛЬНО закрылось. */
    async close(
        tails: ReadonlyMap<string, PozvonTails>,
    ): Promise<Map<string, PozvonTails>> {
        const all = [...tails.values()].filter(hasTails);
        if (!all.length) return new Map();
        const tasks = await this.closeTasks(
            all.flatMap(item => item.tasks.map(task => task.taskId)),
        );
        const deals = await this.closeDeals(all.flatMap(item => item.deals));
        const elements = new Set<string>();
        for (const spec of this.smarts) {
            const ids = all.flatMap(item =>
                item.elements
                    .filter(element => element.smart === spec.smart)
                    .map(element => element.itemId),
            );
            for (const id of await this.closeElements(spec, ids)) {
                elements.add(`${spec.smart}_${id}`);
            }
        }
        const closed = new Map<string, PozvonTails>();
        const missed: string[] = [];
        for (const [key, item] of tails) {
            closed.set(key, {
                tasks: item.tasks.filter(task => tasks.has(task.taskId)),
                deals: item.deals.filter(deal => deals.has(deal.dealId)),
                elements: item.elements.filter(element =>
                    elements.has(`${element.smart}_${element.itemId}`),
                ),
            });
            missed.push(
                ...item.tasks
                    .filter(task => !tasks.has(task.taskId))
                    .map(task => `задача ${task.taskId}`),
                ...item.deals
                    .filter(deal => !deals.has(deal.dealId))
                    .map(deal => `сделка ${deal.dealId}`),
                ...item.elements
                    .filter(
                        element =>
                            !elements.has(`${element.smart}_${element.itemId}`),
                    )
                    .map(element => tailElementTitle(element)),
            );
        }
        if (missed.length) {
            this.logger.error(
                `[pozvon][хвосты] ${this.domain}: не закрылись (${missed.length}) — ${missed.join(', ')}`,
                { telegram: true, domain: this.domain },
            );
        }
        return closed;
    }

    /** Спутники — в стадию закрытия своей воронки, даты планов стираются. */
    private async closeDeals(
        deals: readonly PozvonTailDeal[],
    ): Promise<Set<number>> {
        if (!deals.length) return new Set();
        const categories = new PortalDealColdCategoryService(this.portal);
        const stageOf = new Map(
            [...new Set(deals.map(deal => deal.categoryId))].map(id => [
                id,
                categories.getNoresultDealSageIdByCategoryBitrixId(id),
            ]),
        );
        const cleared = clearedDealPlanDates(this.portal);
        const commands: PozvonUpdateCommand[] = deals.flatMap(deal => {
            const stageId = stageOf.get(deal.categoryId);
            return stageId
                ? [
                      {
                          id: deal.dealId,
                          fields: { STAGE_ID: stageId, ...cleared },
                      },
                  ]
                : [];
        });
        const result = await new PozvonVerifiedWriter(
            this.bitrix,
            this.domain,
        ).update('deal', commands, {
            verify: ['STAGE_ID'],
            label: 'хвосты, сделки',
        });
        return new Set(result.ok);
    }

    /**
     * Задачи: завершить; вставшие в «Ждёт контроля» — принять за
     * постановщика (как при закрытии лидов, решение владельца 14.11.2026).
     * Состояния не прочитались — верим ответу пакета: повторное завершение
     * закрытой задачи Битрикс считает ошибкой.
     */
    private async closeTasks(ids: readonly number[]): Promise<Set<number>> {
        if (!ids.length) return new Set();
        const unsure = await this.batch.send(ids, 'task', (key, id) =>
            this.bitrix.batch.task.complete(key, id),
        );
        const statuses = await this.taskStatuses(ids);
        if (!statuses) return new Set(ids.filter(id => !unsure.has(id)));
        const closed = new Set<number>();
        for (const id of ids) {
            if (await this.isTaskClosed(id, statuses.get(id))) closed.add(id);
        }
        return closed;
    }

    /** Задача закрыта; нет — приёмка или завершение одиночным вызовом. */
    private async isTaskClosed(
        id: number,
        status: string | undefined,
    ): Promise<boolean> {
        if (status === String(EBXTaskStatus.COMPLETED)) return true;
        return status === String(EBXTaskStatus.SUPPOSEDLY_COMPLETED)
            ? this.batch.single(`задача ${id} (приёмка)`, () =>
                  this.bitrix.task.approve(id),
              )
            : this.batch.single(`задача ${id}`, () =>
                  this.bitrix.task.complete(id),
              );
    }

    /** Элементы смарта — в стадию закрытия; повтор безопасен (то же значение). */
    private async closeElements(
        spec: PozvonSmartSpec,
        ids: readonly number[],
    ): Promise<Set<number>> {
        const { closeStageId: stageId, entityTypeId } = spec;
        if (!ids.length || !stageId) return new Set();
        await this.batch.send(ids, spec.smart, (key, id) =>
            this.bitrix.batch.item.update(key, id, entityTypeId, { stageId }),
        );
        const stages = await this.elementStages(entityTypeId, ids);
        const closed = new Set<number>();
        for (const id of ids) {
            const done =
                stages?.get(id) === stageId ||
                (await this.batch.single(
                    tailElementTitle({ smart: spec.smart, itemId: id }),
                    () =>
                        this.bitrix.item.update(id, entityTypeId, { stageId }),
                ));
            if (done) closed.add(id);
        }
        return closed;
    }

    private async taskStatuses(
        ids: readonly number[],
    ): Promise<Map<number, string> | null> {
        return this.batch.states(ids, 'задачи', async chunk => {
            const response = await this.bitrix.task.getList({ ID: chunk }, [
                'ID',
                'STATUS',
            ]);
            const rows = (response?.result?.tasks ?? []) as unknown as Row[];
            return rows.map((row): [unknown, unknown] => [
                row['id'] ?? row['ID'],
                row['status'] ?? row['STATUS'],
            ]);
        });
    }

    private async elementStages(
        entityTypeId: number,
        ids: readonly number[],
    ): Promise<Map<number, string> | null> {
        return this.batch.states(ids, 'элементы', async chunk => {
            const response = await this.bitrix.item.list(
                String(entityTypeId),
                { '@id': chunk } as never,
                ['id', 'stageId'],
            );
            const rows = (response?.result?.items ?? []) as unknown as Row[];
            return rows.map((row): [unknown, unknown] => [
                row['id'],
                row['stageId'],
            ]);
        });
    }
}
