import type { Logger } from '@nestjs/common';
import { EDepartamentGroup } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { BxDepartmentService } from 'libs/bx-department/services/bx-department.service';

/**
 * Id активных менеджеров отдела продаж (bx-department, кэш Redis сутки).
 * null — фильтр недоступен/выключен: работаем без него (fail-open), чтобы
 * сбой department.get не останавливал пилот; факт пишется в лог.
 */
export async function resolveSalesUserIds(
    departments: Pick<BxDepartmentService, 'getFullDepartment'>,
    logger: Pick<Logger, 'warn'>,
    domain: string,
    salesOnlyOverride?: boolean,
): Promise<Set<number> | null> {
    // Дефолт кода: только отдел продаж; per-portal — из настроек админки.
    const salesOnly = salesOnlyOverride ?? true;
    if (!salesOnly) {
        return null;
    }
    try {
        const response = await departments.getFullDepartment(
            domain,
            EDepartamentGroup.sales,
        );
        const ids = new Set(
            (response.department.allUsers ?? [])
                .map(user => Number(user.ID))
                .filter(id => Number.isFinite(id) && id > 0),
        );
        if (!ids.size) {
            logger.warn(
                `Отдел продаж на ${domain} пуст — фильтр менеджеров отключён`,
            );
            return null;
        }
        return ids;
    } catch (error) {
        logger.warn(
            `bx-department недоступен (${domain}): ${(error as Error).message} — сканирую без фильтра менеджеров`,
        );
        return null;
    }
}

/**
 * Кого просить у Битрикса: пересечение отдела продаж и белого списка (оба
 * фильтра — И). Ни одного не задано → undefined, забираем портал целиком.
 * Пустое пересечение — тоже undefined: сузить запрос нечем, а отсев
 * произойдёт в памяти (иначе фильтр «никого» вернул бы всё).
 */
export function buildRequestUserIds(
    salesUserIds: Set<number> | null,
    demoIds: Set<number> | null,
): number[] | undefined {
    if (salesUserIds && demoIds) {
        const both = [...demoIds].filter(id => salesUserIds.has(id));
        return both.length ? both : undefined;
    }
    if (demoIds) return [...demoIds];
    if (salesUserIds) return [...salesUserIds];
    return undefined;
}
