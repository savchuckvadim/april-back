import { BadRequestException, Injectable, Logger } from '@nestjs/common';
import {
    LOCAL_APP_SCOPES,
    LocalAppConnectionService,
    LocalAppPortalRef,
} from '@lib/marketplace-core';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import { BitrixAuthMode, parseBitrixAuthMode, PBXService } from '@lib/pbx';
import {
    AUTH_MODE_STEP_TITLES,
    AuthModeCheckStatus,
    AuthModeCheckStep,
} from './cabinet-auth-mode.constants';

/** Портал, который переключают: домен и member_id + id для настроек. */
export interface AuthModePortal extends LocalAppPortalRef {
    portalId: number;
}

export interface AuthModeStepResult {
    step: AuthModeCheckStep;
    title: string;
    status: AuthModeCheckStatus;
    message: string;
}

export interface AuthModeCheck {
    /** Можно переводить на OAuth: ни одного шага `fail`. */
    ready: boolean;
    steps: AuthModeStepResult[];
}

export interface AuthModeState {
    mode: BitrixAuthMode;
    /** Режим выбран явно (иначе действует умолчание `auto`). */
    stored: boolean;
}

/** Модель портала, видимая через приложение (нужное для шагов проверки). */
interface AppPortalView {
    key: string;
    dealsCount: number;
}

/**
 * Перевод портала между вебхуком и токеном приложения (OAuth) из админки.
 * Перед переводом на OAuth — проверка тем же путём, на который
 * переключаем (PBXService.initApp). Возврат на вебхук — без проверки:
 * это откат.
 */
@Injectable()
export class CabinetAuthModeService {
    private readonly logger = new Logger(CabinetAuthModeService.name);

    constructor(
        private readonly connection: LocalAppConnectionService,
        private readonly pbx: PBXService,
        private readonly settings: PortalAppSettingsService,
    ) {}

    async state(portal: AuthModePortal): Promise<AuthModeState> {
        const domain = this.domainOf(portal);
        const { values, storedKeys } = await this.settings.resolveWithStored(
            domain,
            EnumPortalAppCode.portal,
        );
        return {
            mode: parseBitrixAuthMode(values.bitrixAuthMode),
            stored: storedKeys.includes('bitrixAuthMode'),
        };
    }

    async check(portal: AuthModePortal): Promise<AuthModeCheck> {
        const steps: AuthModeStepResult[] = [];
        const add = (
            step: AuthModeCheckStep,
            status: AuthModeCheckStatus,
            message: string,
        ) =>
            steps.push({
                step,
                title: AUTH_MODE_STEP_TITLES[step],
                status,
                message,
            });

        const connection = await this.connection.status(portal);
        if (!connection.install.installed) {
            add(
                'install',
                'fail',
                'Приложение April на портале не установлено.',
            );
            return finish(steps);
        }
        add('install', 'ok', 'Установка активна.');

        const token = await this.connection.check(portal);
        if (token.result !== 'ok') {
            add('token', 'fail', token.message);
            return finish(steps);
        }
        add('token', 'ok', token.message);

        let view: AppPortalView;
        let granted: string[];
        try {
            ({ view, granted } = await this.probe(this.domainOf(portal)));
        } catch (error) {
            add(
                'scopes',
                'fail',
                `Пробный вызов через приложение не прошёл: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return finish(steps);
        }

        const missing = LOCAL_APP_SCOPES.filter(
            scope => !granted.includes(scope),
        );
        add(
            'scopes',
            missing.length ? 'fail' : 'ok',
            missing.length
                ? `Не хватает прав: ${missing.join(', ')}. Отметьте их в карточке локального приложения в Битрикс24 и переустановите его.`
                : 'Все права на месте.',
        );
        add(
            'portal_model',
            view.dealsCount > 0 ? 'ok' : 'warn',
            view.dealsCount > 0
                ? `Направлений сделок в модели: ${view.dealsCount}.`
                : 'В модели портала нет направлений сделок — проверьте, что портал настроен, иначе фоновые задачи не найдут стадии.',
        );
        add(
            'webhook',
            view.key ? 'ok' : 'warn',
            view.key
                ? 'Вебхук задан: открытые линии и события CRM продолжат работать через него.'
                : 'Вебхука нет: мониторинг открытых линий и события CRM, привязанные вебхуком, работать не будут.',
        );
        return finish(steps);
    }

    /**
     * Сменить режим. На `app` — только если проверка прошла.
     * @throws BadRequestException с шагами проверки, если портал не готов
     */
    async switch(
        portal: AuthModePortal,
        mode: BitrixAuthMode,
    ): Promise<AuthModeState> {
        if (mode === 'app') {
            const check = await this.check(portal);
            if (!check.ready) {
                throw new BadRequestException({
                    message:
                        'Портал не готов к переводу на OAuth — см. шаги проверки',
                    steps: check.steps,
                });
            }
        }
        await this.settings.save(portal.portalId, EnumPortalAppCode.portal, {
            bitrixAuthMode: mode,
        });
        this.logger.log(
            `Portal ${portal.domain}: режим авторизации бэкенда → ${mode} (админка)`,
        );
        return this.state(portal);
    }

    /** Пробные вызовы токеном приложения: права и модель портала. */
    private async probe(
        domain: string,
    ): Promise<{ view: AppPortalView; granted: string[] }> {
        const { bitrix, portal } = await this.pbx.initApp(domain);
        const response = (await bitrix.api.call('scope', {})) as {
            result?: unknown;
        };
        const granted = Array.isArray(response.result)
            ? response.result.filter(
                  (scope): scope is string => typeof scope === 'string',
              )
            : [];
        return {
            view: {
                key: portal.key ?? '',
                dealsCount: portal.deals?.length ?? 0,
            },
            granted,
        };
    }

    private domainOf(portal: AuthModePortal): string {
        if (!portal.domain) {
            throw new BadRequestException(
                'У портала не указан домен Битрикс24',
            );
        }
        return portal.domain;
    }
}

function finish(steps: AuthModeStepResult[]): AuthModeCheck {
    return { ready: steps.every(step => step.status !== 'fail'), steps };
}
