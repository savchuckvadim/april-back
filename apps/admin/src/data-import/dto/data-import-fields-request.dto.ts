import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import {
    IsBoolean,
    IsIn,
    IsOptional,
    IsNotEmpty,
    IsString,
    Matches,
    ValidateIf,
} from 'class-validator';
import { IMPORT_FIELD_TARGETS, ImportFieldTarget } from '@lib/data-import';

/** Домен портала без протокола и слэша. */
const DOMAIN_PATTERN = /^[a-z0-9.-]+\.[a-z]{2,}$/i;
const DOMAIN_MESSAGE =
    'domain — домен портала без протокола (например, example.bitrix24.ru)';

/** Имя пользовательского поля компании или контакта (регистр — на сервере). */
const UF_FIELD_PATTERN = /^UF_CRM_[A-Z0-9_]+$/i;

export class DataImportFieldsQueryDto {
    @ApiProperty({
        description:
            'Домен портала Битрикс24, для которого показываются колонки ' +
            'импорта и поля компании и контакта. Без протокола и ' +
            'завершающего слэша.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    @Matches(DOMAIN_PATTERN, { message: DOMAIN_MESSAGE })
    domain: string;
}

export class DataImportFieldsListQueryDto extends DataImportFieldsQueryDto {
    @ApiPropertyOptional({
        description:
            'true — перечитать модель портала мимо кэшей (кнопка «Обновить» ' +
            'после правки полей в Битриксе руками). Поля компании и ' +
            'контакта из Битрикса читаются заново всегда.',
        example: false,
        type: Boolean,
    })
    @IsOptional()
    @Transform(({ value }) => value === true || value === 'true')
    @IsBoolean()
    refresh?: boolean;
}

export class DataImportFieldColumnDto extends DataImportFieldsQueryDto {
    @ApiProperty({
        description:
            'Колонка импорта (цель карты полей): region — регион, segment — ' +
            'сегмент, listName — название списка строкой, listNameList — ' +
            'название списка в поле-список, amount — сумма, source — ' +
            'источник, competitors — конкуренты, competitorKit — комплект ' +
            'конкурента, competitorRaw — конкурент исходным текстом, inn — ' +
            'ИНН, innPool — все ИНН компании; поля контакта: contactAmount — ' +
            'сумма, contactCompetitors — конкуренты, contactCompetitorKit — ' +
            'комплект конкурента, contactCompetitorRaw — конкурент исходным ' +
            'текстом.',
        enum: IMPORT_FIELD_TARGETS,
        example: 'region',
        type: String,
    })
    @IsString()
    @IsIn(IMPORT_FIELD_TARGETS as unknown as string[])
    column: ImportFieldTarget;
}

export class DataImportFieldMappingSaveDto extends DataImportFieldColumnDto {
    @ApiProperty({
        description:
            'UF-имя существующего поля портала той сущности, чья колонка ' +
            '(компании или контакта), в которое импорт будет писать ' +
            'колонку. null — убрать сопоставление: импорт пишет в наше ' +
            'поле, если оно установлено. Поле должно быть у этой сущности ' +
            'и подходить колонке по типу.',
        example: 'UF_CRM_1791463469310',
        type: String,
        nullable: true,
    })
    @ValidateIf((_, value) => value !== null)
    @IsString()
    @Matches(UF_FIELD_PATTERN, {
        message: 'fieldName — поле портала вида UF_CRM_… или null',
    })
    fieldName: string | null;
}

export class DataImportFieldInstallDto extends DataImportFieldColumnDto {}
