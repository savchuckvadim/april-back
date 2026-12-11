import {
    CallHandler,
    ExecutionContext,
    Injectable,
    NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { PortalSessionRequest } from '@lib/auth';
import { assertSessionPortalDomain } from './data-import-portal-domain.check';

/** Guard не положил сессию в запрос — ручка не под `@PortalSessionProtected`. */
export const DATA_IMPORT_READ_SESSION_MISSING =
    'Сессия портала не определена. Переоткройте приложение из Битрикс24 и повторите.';

/** Домен запроса — не портал сессии (или домена в запросе нет). */
export const DATA_IMPORT_READ_DOMAIN_MISMATCH =
    'Загрузки другого портала недоступны: показываются только загрузки ' +
    'портала, из которого открыто приложение. Переоткройте приложение из ' +
    'Битрикс24 и повторите.';

/**
 * Сверка портала у читающих GET-ручек. PortalSessionGuard сверяет с ключом
 * только тело запроса, а у GET `domain` приходит в query — без этой сверки
 * ключ любого портала читал бы загрузки чужого.
 *
 * Сверяется только портал: сотрудника на чтении нет, «Смотреть как…»
 * остаётся открытым. Ставится на ручку под
 * `@PortalSessionProtected({ enforce: true })` — пометкой
 * `@DataImportReadProtected()`. Несовпадение — 403, до валидации query.
 */
@Injectable()
export class DataImportReadSessionInterceptor implements NestInterceptor {
    intercept(
        context: ExecutionContext,
        next: CallHandler,
    ): Observable<unknown> {
        const request = context
            .switchToHttp()
            .getRequest<PortalSessionRequest>();
        const domain: unknown = request.query.domain;
        assertSessionPortalDomain(domain, request.user, {
            sessionMissing: DATA_IMPORT_READ_SESSION_MISSING,
            domainMismatch: DATA_IMPORT_READ_DOMAIN_MISMATCH,
        });
        return next.handle();
    }
}
