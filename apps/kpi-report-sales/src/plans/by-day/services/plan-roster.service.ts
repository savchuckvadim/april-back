import { Injectable } from '@nestjs/common';
import { BxDepartmentStructureService } from '@lib/bx-department';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { isPlanUserId } from '../constants/plan-days.const';
import { PlanDaysRepository } from './plan-days.repository';

/** userId структуры «не важен» — нужен только состав отдела продаж. */
const ROSTER_PROBE_USER_ID = 0;

/**
 * Ростер планов портала — чьи поля планов зеркало пишет, а смена периода
 * при выключенной настройке переносит в журнал: сотрудники отделов продаж
 * (структура) и все с личными нормами. По возрастанию, без повторов. Без
 * bitrix-состояния.
 */
@Injectable()
export class PlanRosterService {
    constructor(
        private readonly structure: BxDepartmentStructureService,
        private readonly repository: PlanDaysRepository,
    ) {}

    async rosterOf(domain: string, portalId: bigint): Promise<number[]> {
        const [sales, personal] = await Promise.all([
            this.salesUserIds(domain),
            this.repository.personalNormUserIds(portalId),
        ]);
        return [...new Set([...sales, ...personal])]
            .filter(isPlanUserId)
            .sort((a, b) => a - b);
    }

    private async salesUserIds(domain: string): Promise<number[]> {
        const { salesDepartments } = await this.structure.getStructure(
            domain,
            EDepartamentGroup.sales,
            ROSTER_PROBE_USER_ID,
        );
        return (salesDepartments ?? []).flatMap(sales =>
            (sales.allUsers ?? []).map(user => Number(user.ID)),
        );
    }
}
