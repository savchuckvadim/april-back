import { ForbiddenException } from '@nestjs/common';
import type { AuthUser } from '@lib/auth';

/** Владелец ключа сессии портала: то, что guard кладёт в `request.user`. */
export type DataImportPortalSession = Pick<AuthUser, 'domain' | 'bitrixUserId'>;

/** Тексты отказа: у загрузки файла и у чтения загрузок они разные. */
export interface DataImportPortalDomainTexts {
    /** Guard не положил сессию в запрос — ручка не под `@PortalSessionProtected`. */
    sessionMissing: string;
    /** Домена в запросе нет, он не строкой или это не портал ключа. */
    domainMismatch: string;
}

/** Значение от клиента — непустая строка (массив, объект, число — нет). */
export const isFilledText = (value: unknown): value is string =>
    typeof value === 'string' && value.length > 0;

/**
 * Единое правило «домен запроса — портал ключа сессии»: без учёта регистра,
 * как в PortalSessionGuard. Нужна там, где guard домен не видит: multipart
 * разбирается после guard'ов, а query у GET он не читает вовсе.
 *
 * Отказ (403): нет сессии; домена в запросе нет, он пустой или не строкой
 * (`?domain=a&domain=b` приходит списком); в ключе нет домена; порталы разные.
 */
export function assertSessionPortalDomain(
    domain: unknown,
    session: DataImportPortalSession | undefined,
    texts: DataImportPortalDomainTexts,
): asserts session is DataImportPortalSession {
    if (!session) {
        throw new ForbiddenException(texts.sessionMissing);
    }
    if (
        !isFilledText(domain) ||
        !isFilledText(session.domain) ||
        domain.toLowerCase() !== session.domain.toLowerCase()
    ) {
        throw new ForbiddenException(texts.domainMismatch);
    }
}
