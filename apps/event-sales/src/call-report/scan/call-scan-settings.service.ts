import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    CALL_SCAN_SETTING_KEYS,
    VENDOR_SETTINGS_READER,
    envOnlyReader,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import {
    callScanSettingsOf,
    type CallScanSettings,
} from './call-scan-settings.util';

/**
 * Настройки сканера звонков из «Настроек приложения» (группа «Разборы
 * звонков»): режим «звонки из карточки клиента» и выдержка после конца
 * звонка. Читаются на каждый проход сканера одним обращением (читатель
 * держит значения около минуты). Сбой чтения не останавливает скан —
 * действуют значения по умолчанию.
 */
@Injectable()
export class CallScanSettingsService {
    private readonly logger = new Logger(CallScanSettingsService.name);
    private readonly settings: VendorSettingsReader;

    constructor(
        configService: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
    ) {
        this.settings =
            settings ?? envOnlyReader(key => configService.get<string>(key));
    }

    async read(): Promise<CallScanSettings> {
        try {
            return callScanSettingsOf(
                await this.settings.getMany(CALL_SCAN_SETTING_KEYS),
            );
        } catch (error) {
            this.logger.warn(
                `Настройки сканера звонков не прочитаны (${(error as Error).message}) — действуют значения по умолчанию`,
            );
            return callScanSettingsOf({});
        }
    }
}
