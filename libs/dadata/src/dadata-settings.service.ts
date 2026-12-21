import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    envOnlyReader,
    VENDOR_SETTINGS_READER,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import { DADATA_CREDENTIAL_KEYS } from './dadata.constants';
import { DadataKeyNotConfiguredError } from './dadata.errors';

export interface DadataCredentials {
    apiKey: string;
    /** Секретный ключ (нужен только методам стандартизации); может отсутствовать. */
    secretKey: string | null;
}

/**
 * Ключи DaData из настроек вендора (админка, группа «DaData»), запасной путь —
 * env с теми же именами. Правка в админке действует без перезапуска.
 */
@Injectable()
export class DadataSettingsService {
    private readonly reader: VendorSettingsReader;

    constructor(
        config: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        reader?: VendorSettingsReader,
    ) {
        this.reader = reader ?? envOnlyReader(key => config.get<string>(key));
    }

    /** @throws DadataKeyNotConfiguredError ключа нет */
    async getCredentials(): Promise<DadataCredentials> {
        const values = await this.reader.getMany([
            DADATA_CREDENTIAL_KEYS.apiKey,
            DADATA_CREDENTIAL_KEYS.secretKey,
        ]);
        const apiKey = values[DADATA_CREDENTIAL_KEYS.apiKey]?.trim();
        if (!apiKey) throw new DadataKeyNotConfiguredError();
        return {
            apiKey,
            secretKey: values[DADATA_CREDENTIAL_KEYS.secretKey]?.trim() || null,
        };
    }
}
