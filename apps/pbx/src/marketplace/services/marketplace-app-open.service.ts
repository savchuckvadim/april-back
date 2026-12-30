import { Injectable } from '@nestjs/common';
import { MarketplaceInstallStatus } from '../dto/marketplace-install.dto';
import { BitrixOpenPayload } from '../lib/parse-install-params.util';
import { MarketplaceOpenTokenService } from './marketplace-open-token.service';
import { MarketplaceRequestVerifierService } from './marketplace-request-verifier.service';
import {
    MarketplaceSessionService,
    PortalSessionState,
} from './marketplace-session.service';

/** Состояние для кабинета, когда сессии нет. */
const UNAUTHORIZED_STATE = 'unauthorized';

export interface AppOpenOutcome {
    status: MarketplaceInstallStatus;
    state: PortalSessionState | typeof UNAUTHORIZED_STATE;
    /** Одноразовый код сессии */
    code?: string;
    /** Почему сессии нет */
    reason?: string;
    /** Причина отказа для человека; нет — её покажет сам кабинет */
    message?: string;
}

/**
 * Открытие основного приложения «April»: сначала проверка запроса, потом
 * запись токенов (бесплатное обновление пары) и сессия кабинета.
 */
@Injectable()
export class MarketplaceAppOpenService {
    constructor(
        private readonly verifier: MarketplaceRequestVerifierService,
        private readonly openToken: MarketplaceOpenTokenService,
        private readonly sessionService: MarketplaceSessionService,
    ) {}

    async open(payload: BitrixOpenPayload): Promise<AppOpenOutcome> {
        const verdict = await this.verifier.verify(payload);
        if (!verdict.ok) {
            return {
                status: 'fail',
                state: UNAUTHORIZED_STATE,
                reason: verdict.reason,
                // Нет данных портала — страницу открыли не из Битрикс24:
                // об этом кабинет говорит сам.
                message:
                    verdict.reason === 'no_context'
                        ? undefined
                        : verdict.message,
            };
        }

        const { request, profile, isFirstConnection } = verdict;
        const stored = await this.openToken.store(request, {
            isFirstConnection,
        });
        const session = await this.sessionService.openSession(request, profile);
        return session.ok
            ? {
                  status: stored.status,
                  state: session.state,
                  code: session.code,
              }
            : {
                  status: 'fail',
                  state: UNAUTHORIZED_STATE,
                  reason: session.reason,
              };
    }
}
