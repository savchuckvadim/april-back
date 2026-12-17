import { Injectable, Logger } from '@nestjs/common';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { isPlanUserId, PLAN_DAYS_LOG_TAG } from '../constants/plan-days.const';
import { PlanDaysRepository } from './plan-days.repository';

/** userId структуры «не важен» — нужен только состав отдела продаж. */
const ROSTER_PROBE_USER_ID = 0;

/** Без повторов, только Bitrix ID в пределах integer, по возрастанию. */
const sortedIds = (userIds: readonly number[]): number[] =>
    [...new Set(userIds)].filter(isPlanUserId).sort((a, b) => a - b);

/**
 * Ростер планов портала — чьи поля планов зеркало пишет, а смена периода
 * при выключенной настройке переносит в журнал: сотрудники отделов продаж
 * (структура) и все с личными нормами. Отдельно — только сотрудники
 * отделов продаж: строки «Сейчас действует» и предпросмотр общей нормы
 * (как строки календаря), проверка «у всех одно значение» первого
 * переноса. По возрастанию, без повторов. Без bitrix-состояния.
 */
@Injectable()
export class PlanRosterService {
    private readonly logger = new Logger(PlanRosterService.name);

    constructor(
        private readonly structure: BxDepartmentStructureService,
        private readonly repository: PlanDaysRepository,
    ) {}

    async rosterOf(domain: string, portalId: bigint): Promise<number[]> {
        const [sales, personal] = await Promise.all([
            this.salesUserIds(domain),
            this.repository.personalNormUserIds(portalId),
        ]);
        return sortedIds([...sales, ...personal]);
    }

    /** Сотрудники отделов продаж портала (структура). */
    async salesUserIds(domain: string): Promise<number[]> {
        const { salesDepartments } = await this.structure.getStructure(
            domain,
            EDepartamentGroup.sales,
            ROSTER_PROBE_USER_ID,
        );
        return sortedIds(
            (salesDepartments ?? []).flatMap(sales =>
                (sales.allUsers ?? []).map(user => Number(user.ID)),
            ),
        );
    }

    /**
     * Сотрудники отделов продаж; структура не прочиталась — null и warn:
     * экран норм и перенос из-за структуры не падают, у каждого
     * вызывающего свой запасной путь.
     */
    async salesUserIdsOrNull(domain: string): Promise<number[] | null> {
        try {
            return await this.salesUserIds(domain);
        } catch (error) {
            const reason =
                error instanceof Error ? error.message : String(error);
            this.logger.warn(
                `${PLAN_DAYS_LOG_TAG} ${domain}: структура отделов продаж не прочиталась — ${reason}`,
            );
            return null;
        }
    }
}
