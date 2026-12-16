import { Logger } from '@nestjs/common';
import { BitrixService, IBXDeal } from '@/modules/bitrix';
import {
    XO_START_BUSY_DUPLICATE_TASK,
    XoStartBusyDuplicateTask,
} from '@lib/portal-lib/store/app-settings/portal-app-settings.schema';
import { getErrorDetails } from '@/shared';
import { ActiveStaffService } from '../../../shared/active-staff/active-staff.service';
import { UserNameResolver } from '../../../shared/lead-request/user-name.resolver';
import {
    buildColdBusyDuplicateNote,
    buildColdSkipBusyNote,
    decideColdAssign,
    findBusyBaseDeals,
    findWorkerOpenTasks,
    pickBusyWorker,
} from '../../lib/cold-busy-mode';
import { ColdStartDecision } from '../../lib/cold-force.decision';
import { ColdRelations } from '../relations/cold-relations.types';
import { ResolvedColdTarget } from '../target/cold-target.types';

/** Настройки портала для режима `assign` (группа `xo_start`). */
export interface ColdBusyClientOptions {
    /** `xo_start_busy_duplicate_task`: ставить ли вторую задачу работающему. */
    duplicateTask: XoStartBusyDuplicateTask;
    /** `xo_start_busy_reset_base_stage`: возвращать ли его основную в «Холодные». */
    resetBaseStage: boolean;
}

/** Дефолты схемы настроек — когда настройки портала не прочитались. */
export const COLD_BUSY_CLIENT_DEFAULT_OPTIONS: ColdBusyClientOptions = {
    duplicateTask: XO_START_BUSY_DUPLICATE_TASK.skipXo,
    resetBaseStage: false,
};

/**
 * Итог шага по одной цели.
 *  - `free` — режим не задан, открытых основных нет либо они без
 *    ответственного: обычный путь (решение по `force`, закрытие, старт);
 *  - `skipped` — обзвон не ставится, в карточку запуска уходит пояснение
 *    (обход либо «задача уже есть»); закрытия и записей коллегам нет;
 *  - `assign` — обзвон ставится работающему: цель с подменённым
 *    `responsible`, решение `assign` и его основная как сохраняемая.
 */
export type ColdBusyVerdict =
    | {
          kind: 'free';
          /**
           * `assign`: ответственные открытых основных, которые не работают
           * (аккаунт выключен, отдел неработающих). Их сделки для решения по
           * `force` — ничья работа: клиент свободен, обычный старт.
           */
          inactiveResponsibleIds?: number[];
      }
    | { kind: 'skipped'; note: string }
    | {
          kind: 'assign';
          target: ResolvedColdTarget;
          decision: ColdStartDecision;
          baseDeal: IBXDeal;
          workerId: number;
      };

/**
 * Шаг фазы чтения: клиент уже в работе — что делать (`busy`: `skip` /
 * `assign`). Идёт ПОСЛЕ сбора связей и ДО решения по `force` и закрытия:
 * в обоих режимах чужая работа не трогается, так что до закрытия дело не
 * доходит. Один на окно тишины; не `@Injectable` — создаётся `new` рядом с
 * инстансом Bitrix домена (правило CLAUDE.md про `this.bitrix`).
 */
export class ColdBusyClientStep {
    private readonly logger = new Logger(ColdBusyClientStep.name);

    constructor(
        private readonly domain: string,
        private readonly bitrix: BitrixService,
        private readonly userNames: UserNameResolver,
        private readonly staff: Pick<ActiveStaffService, 'activeUserIds'>,
        readonly options: ColdBusyClientOptions,
    ) {}

    async decide(
        target: ResolvedColdTarget,
        relations: ColdRelations,
    ): Promise<ColdBusyVerdict> {
        const busy = findBusyBaseDeals(target.hook, relations.openBaseDeals);
        if (!busy.length) return { kind: 'free' };

        if (target.hook.busyMode === 'skip') {
            const names = await this.userNames.resolve(
                this.domain,
                this.bitrix,
                busy.map(deal => deal.responsibleId),
            );
            this.logger.log(
                `[v2] hook=${target.hookKey}: busy=skip: у клиента открыта основная сделка ` +
                    `${busy.map(deal => `#${deal.dealId} (сотрудник #${deal.responsibleId})`).join(', ')} — ` +
                    'обход: работа не тронута, обзвон не поставлен',
            );
            return {
                kind: 'skipped',
                note: buildColdSkipBusyNote({
                    domain: this.domain,
                    deals: busy,
                    names,
                }),
            };
        }

        // `assign`: обзвон — тому, кто ведёт клиента и работает.
        const ownerIds = [
            ...new Set(
                busy.map(deal => deal.responsibleId).filter(id => id > 0),
            ),
        ];
        const activeIds = await this.activeIds(ownerIds);
        const worker = pickBusyWorker(busy, activeIds);
        const baseDeal = worker
            ? relations.openBaseDeals.find(
                  deal => Number(deal.ID) === worker.dealId,
              )
            : undefined;
        if (!worker || !baseDeal) {
            const inactive = activeIds
                ? ownerIds.filter(id => !activeIds.has(id))
                : [];
            this.logger.log(
                `[v2] hook=${target.hookKey}: busy=assign: открытые основные без работающего ответственного ` +
                    `(не работают: ${inactive.length ? inactive.map(id => `#${id}`).join(', ') : 'нет'}) — ` +
                    'клиент свободен, обычный старт на ответственного из хука',
            );
            return { kind: 'free', inactiveResponsibleIds: inactive };
        }
        const existing = findWorkerOpenTasks(
            relations.tasks,
            worker.responsibleId,
            this.options.duplicateTask,
        );
        if (existing.length) {
            const names = await this.userNames.resolve(
                this.domain,
                this.bitrix,
                [worker.responsibleId],
            );
            this.logger.log(
                `[v2] hook=${target.hookKey}: busy=assign: у сотрудника #${worker.responsibleId} ` +
                    `уже есть открытые задачи по клиенту (${existing.map(task => `#${task.id}`).join(', ')}; ` +
                    `правило ${this.options.duplicateTask}) — вторую не ставим`,
            );
            return {
                kind: 'skipped',
                note: buildColdBusyDuplicateNote({
                    domain: this.domain,
                    worker,
                    tasks: existing,
                    names,
                }),
            };
        }
        const decision = decideColdAssign(worker);
        this.logger.log(`[v2] hook=${target.hookKey}: ${decision.reason}`);
        return {
            kind: 'assign',
            workerId: worker.responsibleId,
            baseDeal,
            decision,
            // Ответственный новой работы — работающий; постановщик (`created`)
            // остаётся тем, кто запустил обзвон.
            target: {
                ...target,
                hook: {
                    ...target.hook,
                    responsible: String(worker.responsibleId),
                },
            },
        };
    }

    /**
     * Кто из ответственных работает (`ActiveStaffService`: аккаунт включён и
     * не в отделе неработающих). Уволенному звонок не ставим. Портал не
     * ответил — null: считаем работающими всех, ошибиться в сторону «ничего
     * не трогать» дешевле, чем забрать клиента у работающего.
     */
    private async activeIds(
        userIds: number[],
    ): Promise<ReadonlySet<number> | null> {
        if (!userIds.length) return new Set();
        try {
            return await this.staff.activeUserIds(
                this.domain,
                this.bitrix,
                userIds,
            );
        } catch (error) {
            this.logger.warn(
                `[v2] проверка активности сотрудников (${userIds.map(id => `#${id}`).join(', ')}) не удалась — считаем работающими (${getErrorDetails(error).message})`,
            );
            return null;
        }
    }
}
