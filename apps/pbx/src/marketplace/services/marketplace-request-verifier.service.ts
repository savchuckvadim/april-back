import { Injectable, Logger } from '@nestjs/common';
import { BITRIX_APP_CODES } from '@lib/bitrix-setup/app/enums/bitrix-app.enum';
import { MarketplaceAppSecretsResolver } from '@lib/marketplace-core';
import { BitrixAuthServerClient } from '../clients/bitrix-auth-server.client';
import {
    BxProfileResult,
    MarketplaceBxClient,
} from '../clients/marketplace-bx.client';
import {
    BITRIX_LOCAL_APP_STATUS,
    BitrixOpenPayload,
    hasPortalContext,
    PortalRequest,
} from '../lib/parse-install-params.util';
import { isBitrixCloudHost, portalHost } from '../lib/portal-address.util';
import {
    REQUEST_REFUSAL_MESSAGES,
    RequestRefusalReason,
} from '../lib/request-refusal.const';
import {
    KnownPortal,
    KnownPortalRepository,
} from '../persistence/known-portal.repository';
import { MarketplaceInstallRepository } from '../persistence/marketplace-install.repository';
import { PortalRenameReporterService } from './portal-rename-reporter.service';

export type RequestVerdict =
    | { ok: true; request: PortalRequest; profile: BxProfileResult }
    | { ok: false; reason: RequestRefusalReason; message: string };

/**
 * Можно ли верить запросу установки или открытия приложения.
 *
 * Адреса `/install` и `/app` зовёт Битрикс, поэтому сначала проверка и
 * только потом запись — сам сервис портал и установку лишь читает:
 *  1. адрес портала — сохранённый у нас, а у нового портала только облако
 *     Битрикс24: на этот адрес уходит проверка токена;
 *  2. живой REST-вызов `profile`: токен действует, и видно, чей он;
 *  3. ключ приложения (application_token) тот же, что при установке, —
 *     Битрикс присылает его каждый раз, и этого достаточно. Ключ другой
 *     или портал новый — чей это токен, говорит сервер авторизации
 *     Битрикса, а действующее подключение заменяет только администратор.
 */
@Injectable()
export class MarketplaceRequestVerifierService {
    private readonly logger = new Logger(
        MarketplaceRequestVerifierService.name,
    );
    private readonly appCode = BITRIX_APP_CODES.GARANT as string;

    constructor(
        private readonly knownPortals: KnownPortalRepository,
        private readonly installs: MarketplaceInstallRepository,
        private readonly appSecrets: MarketplaceAppSecretsResolver,
        private readonly bxClient: MarketplaceBxClient,
        private readonly authServer: BitrixAuthServerClient,
        private readonly renameReporter: PortalRenameReporterService,
    ) {}

    async verify(payload: BitrixOpenPayload): Promise<RequestVerdict> {
        if (!hasPortalContext(payload)) {
            return this.refuse('no_context', payload);
        }
        const known = await this.knownPortals.find({
            memberId: payload.member_id,
            host: payload.domain,
            appCode: this.appCode,
        });
        const addressReason = checkAddress(known, payload);
        if (addressReason) {
            if (known && addressReason === 'domain_changed') {
                await this.renameReporter.report(known, payload);
            }
            return this.refuse(addressReason, payload);
        }
        if (await this.isAnotherApp(payload)) {
            return this.refuse('another_app', payload);
        }

        const profile = await this.bxClient.getProfile(
            payload.domain,
            payload.access_token,
        );
        if (!profile.ok) {
            return this.refuse('rest_verify_failed', payload);
        }
        const reason = this.isSameInstall(known, payload)
            ? null
            : await this.checkNewConnection(known, payload, profile.isAdmin);
        return reason
            ? this.refuse(reason, payload)
            : { ok: true, request: payload, profile };
    }

    /**
     * Открыли приложение из Маркета на портале, где внесены ключи СВОЕГО
     * локального приложения. Установка у портала одна, и чужой токен затёр бы
     * рабочий: ключами локального приложения его не обновить.
     */
    private async isAnotherApp(request: PortalRequest): Promise<boolean> {
        if (
            !request.app_status ||
            request.app_status === BITRIX_LOCAL_APP_STATUS
        ) {
            return false;
        }
        return this.appSecrets.hasLocalKeys({
            memberId: request.member_id,
            domain: request.domain,
        });
    }

    /** Портал известен полностью, и ключ приложения совпал с сохранённым. */
    private isSameInstall(
        known: KnownPortal | null,
        request: PortalRequest,
    ): boolean {
        if (!known?.memberId || !known.domain) return false;
        return this.hasSavedAppToken(known, request);
    }

    private hasSavedAppToken(
        known: KnownPortal,
        request: PortalRequest,
    ): boolean {
        if (!known.install) return false;
        const saved = this.installs.getApplicationToken(known.install);
        return saved !== null && saved === request.application_token;
    }

    /** Портал новый или приложение поставили заново; null — можно принять. */
    private async checkNewConnection(
        known: KnownPortal | null,
        request: PortalRequest,
        isAdmin: boolean,
    ): Promise<RequestRefusalReason | null> {
        // С прежним ключом приложения подключение не меняется, а только
        // дозаполняется: хватит подтверждения сервера авторизации.
        const replacesInstall =
            !!known?.install && !this.hasSavedAppToken(known, request);
        if (replacesInstall && !isAdmin) return 'admin_required';

        const result = await this.authServer.findTokenOwner(
            request.access_token,
        );
        if (!result.ok) {
            return result.unavailable
                ? 'auth_server_unavailable'
                : 'rest_verify_failed';
        }
        const { host, memberId, clientId } = result.owner;
        if (
            (host && host !== request.domain) ||
            (memberId && memberId !== request.member_id)
        ) {
            return 'portal_mismatch';
        }
        if (clientId && (await this.isForeignClient(clientId, request))) {
            return 'another_app';
        }
        if (host && memberId) return null;

        // Токен на этом портале действует (profile ответил), но сверить не
        // с чем — тогда подключить портал может только его администратор.
        this.logger.warn(
            `Сервер авторизации не назвал ${host ? 'member_id' : 'адрес'} портала ${request.domain}`,
        );
        return isAdmin ? null : 'admin_required';
    }

    /** Токен выдан не тому приложению, чьи ключи внесены порталу. */
    private async isForeignClient(
        clientId: string,
        request: PortalRequest,
    ): Promise<boolean> {
        const identity = {
            memberId: request.member_id,
            domain: request.domain,
        };
        if (!(await this.appSecrets.hasLocalKeys(identity))) return false;
        const { secrets } = await this.appSecrets.resolve(identity);
        return secrets.clientId !== clientId;
    }

    private refuse(
        reason: RequestRefusalReason,
        payload: BitrixOpenPayload,
    ): RequestVerdict {
        this.logger.warn(
            `Запрос не принят (${reason}): канал ${payload.channel}, портал ${payload.domain ?? '-'}, member_id ${payload.member_id ?? '-'}`,
        );
        return { ok: false, reason, message: REQUEST_REFUSAL_MESSAGES[reason] };
    }
}

/** Можно ли отправлять проверку токена на адрес из запроса; null — можно. */
function checkAddress(
    known: KnownPortal | null,
    request: PortalRequest,
): RequestRefusalReason | null {
    if (known?.memberId && known.memberId !== request.member_id) {
        return 'portal_mismatch';
    }
    const savedHost = portalHost(known?.domain);
    if (savedHost) {
        return savedHost === request.domain ? null : 'domain_changed';
    }
    return isBitrixCloudHost(request.domain) ? null : 'unknown_domain';
}
