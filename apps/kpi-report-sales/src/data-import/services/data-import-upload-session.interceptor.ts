import {
    CallHandler,
    ExecutionContext,
    Injectable,
    NestInterceptor,
} from '@nestjs/common';
import type { Observable } from 'rxjs';
import type { PortalSessionRequest } from '@lib/auth';
import {
    assertUploadMatchesPortalSession,
    type DataImportUploadActor,
} from './data-import-upload-session.check';

/** Поля тела для сверки; тело не объектом — полей нет. */
function actorOf(body: unknown): DataImportUploadActor {
    if (typeof body !== 'object' || body === null) return {};
    const fields = body as Record<string, unknown>;
    return { domain: fields.domain, requesterUserId: fields.requesterUserId };
}

/**
 * Сверка multipart-тела загрузки с сессией портала. PortalSessionGuard
 * отрабатывает до разбора multipart: ключ он проверяет и кладёт владельца в
 * `request.user`, но `domain` и `requesterUserId` тела ещё не видит.
 *
 * Ставится в `@UseInterceptors` строго ПОСЛЕ FileInterceptor (тот разбирает
 * тело) и только на ручку под `@PortalSessionProtected({ enforce: true })`.
 * Несовпадение — 403, до валидации DTO и до use-case.
 */
@Injectable()
export class DataImportUploadSessionInterceptor implements NestInterceptor {
    intercept(
        context: ExecutionContext,
        next: CallHandler,
    ): Observable<unknown> {
        const request = context
            .switchToHttp()
            .getRequest<PortalSessionRequest>();
        const body: unknown = request.body;
        assertUploadMatchesPortalSession(actorOf(body), request.user);
        return next.handle();
    }
}
