import { ForbiddenException, Injectable } from '@nestjs/common';
import { BxSuperUserService } from '@lib/bx-department/services/bx-super-user.service';
import { DataImportSession } from '../session/data-import-session.types';

/** Своя загрузка: загрузил файл, запустил проверку или запись. */
export const isOwnDataImport = (
    session: DataImportSession,
    userId: string,
): boolean =>
    session.createdByUserId === userId ||
    session.duplicatesStartedByUserId === userId ||
    session.writeStartedByUserId === userId;

/**
 * Кто может останавливать и откатывать загрузку: автор (свои загрузки) и
 * суперпользователь April (vendor_super_users) — любые. Видят загрузки все.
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
