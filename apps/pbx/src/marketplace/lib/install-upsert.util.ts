import { MarketplaceInstallResultDto } from '../dto/marketplace-install.dto';
import type { UpsertInstallInput } from '../persistence/marketplace-install.repository';
import type { BitrixInstallTokenPayload } from './parse-install-params.util';

/** Срок жизни access-токена Битрикса, если запрос его не назвал. */
const DEFAULT_TOKEN_TTL_SECONDS = 3600;

export interface UpsertInstallContext {
    portalId: bigint;
    appCode: string;
    /** true — установка приложения, false — обычное открытие. */
    installation: boolean;
}

/** Запись установки из запроса Битрикса (токены в нём уже проверены). */
export function toUpsertInstallInput(
    payload: BitrixInstallTokenPayload,
    context: UpsertInstallContext,
    now: number = Date.now(),
): UpsertInstallInput {
    return {
        ...context,
        domain: payload.domain,
        lang: payload.lang,
        scope: payload.scope,
        tokens: {
            accessToken: payload.access_token as string,
            refreshToken: payload.refresh_token as string,
            expiresAt: new Date(
                now + (payload.expires_in ?? DEFAULT_TOKEN_TTL_SECONDS) * 1000,
            ),
            applicationToken: payload.application_token,
        },
    };
}

/** Ответ до того, как стало известно, что всё получилось. */
export function failedInstallResult(
    payload: BitrixInstallTokenPayload,
    message?: string,
): MarketplaceInstallResultDto {
    return {
        status: 'fail',
        channel: payload.channel,
        domain: payload.domain,
        memberId: payload.member_id,
        ...(message ? { message } : {}),
    };
}
