import { ForbiddenException } from '@nestjs/common';
import {
    assertSessionPortalDomain,
    type DataImportPortalSession,
    isFilledText,
} from './data-import-portal-domain.check';

/** Guard не положил сессию в запрос — ручка не под `@PortalSessionProtected`. */
export const DATA_IMPORT_UPLOAD_SESSION_MISSING =
    'Сессия портала не определена. Переоткройте приложение из Битрикс24 и загрузите файл заново.';

/** Домен запроса — не портал сессии (или домена в запросе нет). */
export const DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH =
    'Файл загружается не на тот портал, из которого открыто приложение. ' +
    'Переоткройте приложение из Битрикс24 и загрузите файл заново.';

/** Сотрудник запроса — не владелец сессии (или сотрудника в запросе нет). */
export const DATA_IMPORT_UPLOAD_USER_MISMATCH =
    'Загружать файл можно только от своего имени. Если включён режим ' +
    '«Смотреть как…» — выйдите из него и загрузите файл заново.';

/**
 * Кто и на какой портал загружает файл — по телу запроса. Тело приходит от
 * клиента, поэтому тип полей не гарантирован: не строка — несовпадение.
 */
export interface DataImportUploadActor {
    domain?: unknown;
    requesterUserId?: unknown;
}

/**
 * Сверка загрузки файла с сессией портала: домен (общее правило —
 * assertSessionPortalDomain) и сотрудник запроса обязаны совпасть с ключом
 * сессии. Нужна там, где guard сверить тело не может: multipart разбирается
 * уже после guard'ов. Нет сессии, нет поля, поле не строкой — тоже отказ.
 * «Смотреть как…» здесь закрыт: загрузка — запись, автор только сам.
 */
export function assertUploadMatchesPortalSession(
    actor: DataImportUploadActor,
    session: DataImportPortalSession | undefined,
): void {
    assertSessionPortalDomain(actor.domain, session, {
        sessionMissing: DATA_IMPORT_UPLOAD_SESSION_MISSING,
        domainMismatch: DATA_IMPORT_UPLOAD_DOMAIN_MISMATCH,
    });
    if (
        !isFilledText(actor.requesterUserId) ||
        actor.requesterUserId !== session.bitrixUserId
    ) {
        throw new ForbiddenException(DATA_IMPORT_UPLOAD_USER_MISMATCH);
    }
}
