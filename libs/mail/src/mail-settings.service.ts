import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    envOnlyReader,
    MAIL_FROM_KEY,
    MAIL_HOST_KEY,
    MAIL_LOGIN_KEY,
    MAIL_PASSWORD_KEY,
    MAIL_PORT_KEY,
    MAIL_SETTING_KEYS,
    validatePort,
    VENDOR_SETTINGS_READER,
    type VendorSettingsReader,
} from '@lib/vendor-settings';

/** Порт, на котором шифрование начинается сразу при соединении. */
const IMPLICIT_TLS_PORT = 465;

/** Действующие настройки почты. */
export interface MailSettings {
    host: string | null;
    port: number | null;
    secure: boolean;
    login: string | null;
    password: string | null;
    /** Отправитель; не задан — ящик. */
    from: string | null;
}

/** Настройки, с которыми можно отправлять. */
export interface ReadyMailSettings extends MailSettings {
    host: string;
    port: number;
    login: string;
    password: string;
    from: string;
}

export const isMailReady = (
    settings: MailSettings,
): settings is ReadyMailSettings =>
    Boolean(
        settings.host && settings.port && settings.login && settings.password,
    );

/**
 * Настройки почты: значение из админки, иначе из окружения. Читаются перед
 * каждым письмом, поэтому правка действует без перезапуска.
 */
@Injectable()
export class MailSettingsService {
    private readonly reader: VendorSettingsReader;

    constructor(
        config: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        reader?: VendorSettingsReader,
    ) {
        this.reader = reader ?? envOnlyReader(key => config.get<string>(key));
    }

    async current(): Promise<MailSettings> {
        const values = await this.reader.getMany(MAIL_SETTING_KEYS);
        const text = (key: string): string | null =>
            values[key]?.trim() || null;
        const portText = text(MAIL_PORT_KEY);
        const port =
            portText && !validatePort(portText) ? Number(portText) : null;
        const login = text(MAIL_LOGIN_KEY);
        return {
            host: text(MAIL_HOST_KEY),
            port,
            secure: port === IMPLICIT_TLS_PORT,
            login,
            password: text(MAIL_PASSWORD_KEY),
            from: text(MAIL_FROM_KEY) ?? login,
        };
    }
}
