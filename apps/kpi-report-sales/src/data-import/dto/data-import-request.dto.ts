import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsBoolean,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    Max,
    Min,
} from 'class-validator';

/** Bitrix-id сотрудника — только цифры (так же сверяет guard сессии). */
export const BITRIX_USER_ID_PATTERN = /^\d+$/;

/** Максимум компаний с совпадениями на одной странице ответа. */
export const DATA_IMPORT_MATCHES_PAGE_MAX = 500;

/** Кто и на каком портале действует с загрузкой. */
export class DataImportActorRequestDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, которому принадлежит загрузка. Загрузка ' +
            'другого портала не находится (404).',
        type: String,
        example: 'april.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'Bitrix-id сотрудника, который действует (сверяется с сессией ' +
            'портала). Останавливать проверку может только тот, кто загрузил ' +
            'файл или запустил проверку, и суперпользователь April.',
        type: String,
        example: '447',
    })
    @IsString()
    @Matches(BITRIX_USER_ID_PATTERN)
    requesterUserId: string;
}

/** Запуск проверки дублей загрузки. */
export class DataImportDuplicatesStartRequestDto extends DataImportActorRequestDto {
    @ApiPropertyOptional({
        description:
            'Id WS-подключения фронта: ему придут события хода проверки ' +
            '(data-import:duplicates:progress/done/error/cancelled). Все ' +
            'сотрудники портала получают их и в комнате data-import:<домен>.',
        type: String,
        example: 'f3Jk2Lm9Qw',
    })
    @IsOptional()
    @IsString()
    socketId?: string;

    @ApiPropertyOptional({
        description:
            'Проверить заново, даже если проверка этой загрузки уже готова. ' +
            'Идущая или ждущая очереди проверка не перезапускается.',
        type: Boolean,
        default: false,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    forceRefresh?: boolean;
}

/** Портал загрузки — для читающих ручек загрузки (предпросмотр, проверка). */
export class DataImportDomainQueryDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24, которому принадлежит загрузка.',
        type: String,
        example: 'april.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;
}

/** Параметры чтения состояния загрузки. */
export class DataImportStatusQueryDto extends DataImportDomainQueryDto {
    @ApiPropertyOptional({
        description:
            'С какой компании (по порядку файла) отдавать список совпадений.',
        type: Number,
        minimum: 0,
        default: 0,
        example: 0,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    offset?: number;

    @ApiPropertyOptional({
        description: `Сколько компаний с совпадениями отдать (до ${DATA_IMPORT_MATCHES_PAGE_MAX}).`,
        type: Number,
        minimum: 0,
        maximum: DATA_IMPORT_MATCHES_PAGE_MAX,
        default: 100,
        example: 100,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(0)
    @Max(DATA_IMPORT_MATCHES_PAGE_MAX)
    limit?: number;
}
