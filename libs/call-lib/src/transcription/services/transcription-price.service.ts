import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import {
    decimalSettingValue,
    envOnlyReader,
    integerSettingValue,
    type IntegerSettingRule,
    TRANSCRIPTION_SPEND_SETTING_RULES,
    VENDOR_SETTINGS_READER,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import type { TranscriptionSpendPrices } from '../lib/transcription-spend.util';

const RULES = TRANSCRIPTION_SPEND_SETTING_RULES;

/**
 * Цены распознавания для расхода, копеек за минуту, — из «Настроек
 * приложения», иначе из окружения, иначе по умолчанию: Яндекс
 * (YANDEX_STT_KOPECKS_PER_MINUTE, целая, 60) и облачный Whisper Cloud.ru
 * (CLOUDRU_WHISPER_KOPECKS_PER_MINUTE, дробная, 36,6). Одни цены на
 * страницу расхода в админке и на оповещение о месячном лимите Яндекса.
 */
@Injectable()
export class TranscriptionPriceService {
    private readonly logger = new Logger(TranscriptionPriceService.name);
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

    async prices(): Promise<TranscriptionSpendPrices> {
        const [yandex, cloudru] = await Promise.all([
            this.read('YANDEX_STT_KOPECKS_PER_MINUTE', integerSettingValue),
            this.read(
                'CLOUDRU_WHISPER_KOPECKS_PER_MINUTE',
                decimalSettingValue,
            ),
        ]);
        return { yandex, cloudru };
    }

    /** Сбой чтения настройки расчёт не роняет — действует цена по умолчанию. */
    private async read(
        key: keyof typeof RULES,
        parse: (raw: string | null, rule: IntegerSettingRule) => number,
    ): Promise<number> {
        const rule = RULES[key];
        try {
            return parse(await this.settings.get(key), rule);
        } catch (error) {
            this.logger.warn(
                `Цена ${key} не прочиталась, считаю по умолчанию: ${(error as Error).message}`,
            );
            return rule.defaultValue;
        }
    }
}
