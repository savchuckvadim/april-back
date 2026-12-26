import { Injectable } from '@nestjs/common';
import { MailSettings, MailSettingsService, isMailReady } from '@lib/mail';
import {
    VendorSettingsService,
    VendorSettingView,
} from '@lib/portal-lib/store/vendor-settings/vendor-settings.service';
import { MAIL_HOST_KEY, MAIL_SETTING_KEYS } from '@lib/vendor-settings';
import type { MailSettingsStatus, MailSource } from '../mail-settings.types';

/** Что сейчас настроено для исходящей почты и что в этом не так. */
@Injectable()
export class MailSettingsStatusService {
    constructor(
        private readonly vendor: VendorSettingsService,
        private readonly mail: MailSettingsService,
    ) {}

    async status(): Promise<MailSettingsStatus> {
        // Настройку могли сменить на другом узле — читаем из базы.
        this.vendor.refresh();
        const [settings, views] = await Promise.all([
            this.mail.current(),
            this.vendor.views(MAIL_SETTING_KEYS),
        ]);
        const host = views.find(view => view.key === MAIL_HOST_KEY);
        const source = sourceOf(host);
        const changed = lastChange(views);
        return {
            configured: isMailReady(settings),
            source,
            host: settings.host,
            port: settings.port,
            secure: settings.secure,
            login: settings.login,
            passwordSet: Boolean(settings.password),
            from: settings.from,
            warnings: warningsOf(settings),
            envAvailable: host?.envSet ?? false,
            updatedAt: changed?.updatedAt?.toISOString() ?? null,
            updatedBy: changed?.updatedBy ?? null,
        };
    }
}

function sourceOf(host: VendorSettingView | undefined): MailSource {
    return host?.source === 'admin' || host?.source === 'env'
        ? host.source
        : 'none';
}

/** Самая свежая правка из админки. */
function lastChange(
    views: readonly VendorSettingView[],
): VendorSettingView | undefined {
    const time = (view: VendorSettingView) => view.updatedAt?.getTime() ?? 0;
    return views
        .filter(view => view.isSet)
        .sort((a, b) => time(b) - time(a))[0];
}

function warningsOf(settings: MailSettings): string[] {
    const { host, port, login, password, from } = settings;
    if (!host) {
        return [
            'Почтовый сервер не задан — письма не уходят, ссылки на пароль админка показывает для ручной передачи.',
        ];
    }
    const warnings: string[] = [];
    if (!port) {
        warnings.push('Порт не задан — укажите 465 (SSL) или 587 (STARTTLS).');
    }
    if (!login) warnings.push('Ящик не задан — нужен полный адрес.');
    if (!password) warnings.push('Пароль ящика не задан.');
    if (login && from && from.toLowerCase() !== login.toLowerCase()) {
        warnings.push(
            `Отправитель ${from} не совпадает с ящиком ${login} — mail.ru и Яндекс не отправляют от чужого адреса; оставьте поле «Отправитель» пустым.`,
        );
    }
    return warnings;
}
