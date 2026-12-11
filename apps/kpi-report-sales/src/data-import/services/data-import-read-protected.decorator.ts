import { applyDecorators, UseInterceptors } from '@nestjs/common';
import { ApiForbiddenResponse } from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import { DataImportReadSessionInterceptor } from './data-import-read-session.interceptor';

/** Описание 403 читающих ручек в Swagger — то, что происходит на деле. */
export const DATA_IMPORT_READ_FORBIDDEN_DESCRIPTION =
    'Ключ сессии другого портала: domain запроса не совпадает с порталом ' +
    'сессии (или domain не передан одной строкой). Сотрудник на чтении не ' +
    'сверяется — в режиме «Смотреть как…» ручка открыта.';

/**
 * Пометка читающей GET-ручки «Загрузки данных»: ключ сессии портала
 * проверяется всегда (без режима «только лог»), а `domain` из query обязан
 * быть порталом ключа.
 *
 * Одной пометкой, потому что порядок важен: описание 403 ставится после
 * `@PortalSessionProtected` и заменяет его общее описание (оно обещает
 * сверку requesterUserId, которой на чтении нет).
 */
export function DataImportReadProtected(): MethodDecorator {
    return applyDecorators(
        PortalSessionProtected({ enforce: true }),
        UseInterceptors(DataImportReadSessionInterceptor),
        ApiForbiddenResponse({
            description: DATA_IMPORT_READ_FORBIDDEN_DESCRIPTION,
        }),
    );
}
