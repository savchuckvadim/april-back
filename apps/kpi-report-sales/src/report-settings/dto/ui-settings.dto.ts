import { ApiProperty } from '@nestjs/swagger';
import { IsInt, IsPositive, IsString, Max } from 'class-validator';
import {
    REPORT_SETTINGS_USER_ID_MAX,
    REPORT_SETTINGS_USER_ID_MIN,
} from '../constants/report-settings.const';

/**
 * UI-настройки KPI-отчёта (конверсии, видимость блоков, локальные фильтры
 * таблиц и т.п.). Для бэка блоб непрозрачен: фронт сам версионирует формат,
 * бэк только хранит строку per portal+user (изоляция domain+userId).
 */
export class UiSettingsGetRequestDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24.',
        type: String,
        example: 'portal.bitrix24.ru',
    })
    @IsString()
    domain: string;

    @ApiProperty({
        description:
            'Bitrix ID пользователя — ключ его строки настроек. Только ' +
            'положительное целое: ноль и отрицательные заняты строками ' +
            'портала (конфиг и состояние планов) — 400.',
        type: Number,
        example: 447,
        minimum: REPORT_SETTINGS_USER_ID_MIN,
        maximum: REPORT_SETTINGS_USER_ID_MAX,
    })
    @IsInt()
    @IsPositive()
    @Max(REPORT_SETTINGS_USER_ID_MAX)
    userId: number;
}

export class UiSettingsGetResponseDto {
    @ApiProperty({
        type: String,
        nullable: true,
        description: 'JSON-блоб UI-настроек (null — ещё не сохранялись)',
    })
    settings: string | null;

    @ApiProperty({
        type: String,
        nullable: true,
        description: 'ISO-дата последнего сохранения',
    })
    updatedAt: string | null;
}

export class UiSettingsSaveRequestDto extends UiSettingsGetRequestDto {
    @ApiProperty({ description: 'JSON-блоб UI-настроек', type: String })
    @IsString()
    settings: string;
}

export class UiSettingsSaveResponseDto {
    @ApiProperty()
    saved: boolean;
}
