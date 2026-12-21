import type { BxDepartmentStructureService } from '@lib/bx-department';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { BXUserDto } from '../dto/bx-user.dto';

/** Структура без привязки к пользователю: ростер от него не зависит. */
const ROSTER_PROBE_USER_ID = 0;

/**
 * Сотрудники всех отделов продаж портала без повторов (структура
 * `BxDepartmentStructureService`, только активные, снимок кэшируется
 * библиотекой). `LAST_NAME` нормализуется в '' — в подписях не появится
 * «undefined». Общий ростер ночных задач: самопроверка хранилища, запись
 * в Google-таблицу, снимок «Просрочено на конец дня». Перевод
 * `ManagersLoader` и `PlanRosterService` на него — отдельной задачей.
 * НЕ Injectable: сервис структуры — параметр.
 */
export class SalesRosterReader {
    constructor(
        private readonly structure: Pick<
            BxDepartmentStructureService,
            'getStructure'
        >,
    ) {}

    async users(domain: string): Promise<BXUserDto[]> {
        const { salesDepartments } = await this.structure.getStructure(
            domain,
            EDepartamentGroup.sales,
            ROSTER_PROBE_USER_ID,
        );
        const byId = new Map<string, BXUserDto>();
        for (const sales of salesDepartments ?? []) {
            for (const user of sales.allUsers ?? []) {
                const id = String(user.ID);
                if (!byId.has(id)) {
                    byId.set(id, {
                        ID: id,
                        NAME: user.NAME ?? '',
                        LAST_NAME: user.LAST_NAME ?? '',
                    });
                }
            }
        }
        return [...byId.values()];
    }
}
