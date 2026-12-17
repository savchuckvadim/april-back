import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    envOnlyReader,
    validateHttpsUrl,
    VENDOR_SETTINGS_READER,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import {
    APRIL_CONNECT_DEFAULT_BASE_URL,
    APRIL_CONNECT_CREDENTIAL_KEYS,
} from './april-connect.constants';
import {
    AprilConnectInsecureBaseUrlError,
    AprilConnectKeyNotConfiguredError,
} from './april-connect.errors';

export interface AprilConnectCredentials {
    /** Адрес сервера оплат без «/» в конце. */
    baseUrl: string;
    apiKey: string;
}

/**
 * Адрес и ключ сервера оплат из настроек вендора (админка, группа
 * «april-connect»), запасной путь — env с теми же именами. Правка в админке
 * действует без перезапуска.
 */
@Injectable()
export class AprilConnectSettingsService {
    private readonly reader: VendorSettingsReader;

    constructor(
        config: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        reader?: VendorSettingsReader,
    ) {
        this.reader = reader ?? envOnlyReader(key => config.get<string>(key));
    }

    /**
     * @throws AprilConnectKeyNotConfiguredError ключа нет
     * @throws AprilConnectInsecureBaseUrlError адрес не https (кроме localhost);
     *   проверяется и значение из настроек, и из env
     */
    async getCredentials(): Promise<AprilConnectCredentials> {
        const values = await this.reader.getMany([
            APRIL_CONNECT_CREDENTIAL_KEYS.baseUrl,
            APRIL_CONNECT_CREDENTIAL_KEYS.apiKey,
        ]);
        const apiKey = values[APRIL_CONNECT_CREDENTIAL_KEYS.apiKey]?.trim();
        if (!apiKey) throw new AprilConnectKeyNotConfiguredError();
        const baseUrl =
            values[APRIL_CONNECT_CREDENTIAL_KEYS.baseUrl]?.trim() ||
            APRIL_CONNECT_DEFAULT_BASE_URL;
        const insecure = validateHttpsUrl(baseUrl);
        if (insecure) throw new AprilConnectInsecureBaseUrlError(insecure);
        return { baseUrl: baseUrl.replace(/\/+$/, ''), apiKey };
    }
}
