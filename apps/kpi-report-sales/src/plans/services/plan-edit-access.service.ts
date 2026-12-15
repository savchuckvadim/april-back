import { ForbiddenException, Injectable } from '@nestjs/common';
import { RequesterAccessService } from '../../ai-analytics/domain/access/requester-access.service';
import type { RequesterAccess } from '../../ai-analytics/domain/access/perimeter.util';
import { AI_ANALYTICS_ADMIN_ROLES } from '../../ai-analytics/constants/ai-analytics.const';

/** Текст отказа: кто вправе менять планы. */
export const PLAN_EDIT_FORBIDDEN_MESSAGE =
    'Менять планы может руководитель отдела продаж или руководитель над ' +
    'отделами продаж (ЦУП) и суперпользователь April.';

/**
 * Вправе ли пользователь менять планы — серверный двойник фронтового права
 * `PLANS_CONFIGURE` (`front/apps/kpi-sales/modules/shared/access/
 * access.rules.ts`: суперпользователь или headOf op/cup). Тот же источник,
 * что у настройки AI-аналитики (`AI_CONFIGURE` на фронте — «как
 * PLANS_CONFIGURE»): роль из структуры отделов продаж
 * (`RequesterAccessService`, уровень видимости без портальной настройки
 * для рядовых = headOf), суперпользователь — роль cup. Руководитель
 * группы и рядовой — нет. Чистая функция.
 */
export function mayConfigurePlans(
    access: Pick<RequesterAccess, 'role'>,
): boolean {
    return (AI_ANALYTICS_ADMIN_ROLES as readonly string[]).includes(
        access.role,
    );
}

/**
 * Проверка права на правку планов (нормы, дни, правки числа, перенос и
 * сверка полей, старое сохранение полей пользователя): нет права — 403.
 * Без bitrix-состояния.
 */
@Injectable()
export class PlanEditAccessService {
    constructor(private readonly access: RequesterAccessService) {}

    async assertCanEdit(
        domain: string,
        requesterUserId: string,
    ): Promise<void> {
        const access = await this.access.resolve(domain, requesterUserId);
        if (!mayConfigurePlans(access)) {
            throw new ForbiddenException(PLAN_EDIT_FORBIDDEN_MESSAGE);
        }
    }
}
