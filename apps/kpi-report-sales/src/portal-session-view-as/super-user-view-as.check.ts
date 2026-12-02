import { Injectable } from '@nestjs/common';
import type { PortalSessionViewAsCheck } from '@lib/auth';
import { BxSuperUserService } from '@lib/bx-department';

/** Bitrix-id из ключа сессии: только целое положительное, без пробелов и экспоненты. */
const BITRIX_USER_ID_PATTERN = /^[1-9]\d*$/;

/**
 * «Смотреть как…» в отчёте KPI: смотреть витрину от имени другого
 * сотрудника может только суперпользователь вендора на этом портале
 * (таблица `vendor_super_users`, {@link BxSuperUserService} с кэшем в
 * Redis). Сбой БД сервис сам считает «не суперпользователь»; если проверка
 * всё же бросит, guard откажет — отказ в безопасную сторону.
 */
@Injectable()
export class SuperUserViewAsCheck implements PortalSessionViewAsCheck {
    constructor(private readonly superUsers: BxSuperUserService) {}

    canViewAs(domain: string, sessionUserId: string): Promise<boolean> {
        if (!BITRIX_USER_ID_PATTERN.test(sessionUserId)) {
            return Promise.resolve(false);
        }
        return this.superUsers.isSuperUser(domain, Number(sessionUserId));
    }
}
