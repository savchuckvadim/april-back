import { ForbiddenException, Injectable } from '@nestjs/common';
import { PORTAL_SESSION_VIEW_AS_FORBIDDEN_DESCRIPTION } from '@lib/auth';
import { BxSuperUserService } from '@lib/bx-department/services/bx-super-user.service';
import { DataImportSession } from '../session/data-import-session.types';

export const DATA_IMPORT_START_FORBIDDEN =
    'Запускать чужую загрузку может только её автор или суперпользователь April.';

/**
 * Описание 403 для Swagger у пишущих ручек: и причина guard'а сессии, и
 * «загрузка чужая». Ставить декоратор ВЫШЕ @PortalSessionProtected — тогда
 * он применяется последним и не затирается описанием пометки сессии.
 */
export const dataImportForbiddenDescription = (reason: string): string =>
    `${PORTAL_SESSION_VIEW_AS_FORBIDDEN_DESCRIPTION} Либо сессия своя, но ` +
    `загрузка чужая: ${reason}`;

/**
 * Своя загрузка — ТОЛЬКО того, кто загрузил файл (решение владельца
 * 12.12.2026). Запуск проверки или записи «своим» не делает: иначе любой
 * сотрудник мог бы запустить чужую загрузку, а затем откатить её.
 */
export const isOwnDataImport = (
    session: DataImportSession,
    userId: string,
): boolean => session.createdByUserId === userId;

/**
 * Кто может запускать проверку дублей и запись, останавливать и откатывать
 * загрузку: её автор и суперпользователь April (vendor_super_users) — любые.
 * Видят загрузки все сотрудники портала.
 */
@Injectable()
export class DataImportAccessService {
    constructor(private readonly superUsers: BxSuperUserService) {}

    async assertCanManage(
        session: DataImportSession,
        userId: string,
        forbidden: string,
    ): Promise<void> {
        if (isOwnDataImport(session, userId)) return;
        if (await this.superUsers.isSuperUser(session.domain, Number(userId))) {
            return;
        }
        throw new ForbiddenException(forbidden);
    }
}
