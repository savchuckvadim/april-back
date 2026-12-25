import { ApiPropertyOptional } from '@nestjs/swagger';
import {
    ArrayMaxSize,
    IsArray,
    IsOptional,
    IsString,
    MaxLength,
} from 'class-validator';
import { WIDGET_TITLE_MAX_LENGTH } from '@lib/vendor-settings';
import type { WidgetPatch } from '../services/widget.types';

/**
 * Пределы против заведомо негодного тела. Правила для человека (название до
 * 100 знаков, адрес с https://, код места) проверяет сервис: его отказ
 * приходит в `message` по-русски, а отказ ValidationPipe — нет.
 */
const TEXT_MAX_LENGTH = 2000;
const PLACES_MAX_SIZE = 200;
const PLACE_CODE_MAX_LENGTH = 255;

/** Правка виджета: поля нет — не трогаем, null — вернуть по умолчанию. */
export class UpdateWidgetDto implements WidgetPatch {
    @ApiPropertyOptional({
        description: `Название виджета в Битрикс24 — подпись вкладки или пункта меню, от 1 до ${WIDGET_TITLE_MAX_LENGTH} знаков. null — вернуть название по умолчанию; поля нет — не менять.`,
        type: String,
        nullable: true,
        example: 'ОП Звонки',
    })
    @IsOptional()
    @IsString({ message: 'Название: нужна строка' })
    @MaxLength(TEXT_MAX_LENGTH, { message: 'Название: слишком длинное' })
    title?: string | null;

    @ApiPropertyOptional({
        description:
            'Полный адрес страницы виджета, начиная с https://; действует на всех порталах в течение минуты. null — вернуть адрес по умолчанию; поля нет — не менять.',
        type: String,
        nullable: true,
        example: 'https://next.april-app.ru/sales',
    })
    @IsOptional()
    @IsString({ message: 'Адрес фронта: нужна строка' })
    @MaxLength(TEXT_MAX_LENGTH, { message: 'Адрес фронта: слишком длинный' })
    frontUrl?: string | null;

    @ApiPropertyOptional({
        description:
            'Коды мест встройки Битрикс24: хотя бы одно, без повторов. Допустим и код не из справочника, например место смарт-процесса. null — вернуть места по умолчанию; поля нет — не менять.',
        type: [String],
        nullable: true,
        example: ['CRM_DEAL_DETAIL_TAB', 'CRM_DYNAMIC_183_DETAIL_TAB'],
    })
    @IsOptional()
    @IsArray({ message: 'Места встройки: нужен список кодов' })
    @ArrayMaxSize(PLACES_MAX_SIZE, {
        message: `Места встройки: не больше ${PLACES_MAX_SIZE} мест`,
    })
    @IsString({
        each: true,
        message: 'Места встройки: каждый код — строка',
    })
    @MaxLength(PLACE_CODE_MAX_LENGTH, {
        each: true,
        message: 'Места встройки: слишком длинный код места',
    })
    places?: string[] | null;
}
