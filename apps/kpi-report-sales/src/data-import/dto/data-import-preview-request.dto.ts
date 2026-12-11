import { ApiProperty } from '@nestjs/swagger';
import type { SchemaObject } from '@nestjs/swagger/dist/interfaces/open-api-spec.interface';
import { IsNotEmpty, IsString, Matches } from 'class-validator';
import { BITRIX_USER_ID_PATTERN } from './data-import-request.dto';

/**
 * Поля multipart-запроса предпросмотра, кроме самого файла.
 * Файл приходит в поле `file` (xlsx или csv).
 */
export class DataImportPreviewRequestDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, для которого готовится загрузка. ' +
            'На этапе предпросмотра в Битрикс не обращаемся — домен нужен ' +
            'для журнала и следующих шагов (проверка дублей, запись).',
        type: String,
        example: 'april.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'Bitrix-id сотрудника, который загружает файл: он автор загрузки ' +
            'и может остановить её задачи.',
        type: String,
        example: '447',
    })
    @IsString()
    @Matches(BITRIX_USER_ID_PATTERN)
    requesterUserId: string;
}

/** Схема multipart-тела для Swagger: файл + домен. */
export const DATA_IMPORT_PREVIEW_BODY_SCHEMA: SchemaObject = {
    type: 'object',
    properties: {
        file: {
            type: 'string',
            format: 'binary',
            description:
                'Таблица клиентов: .xlsx или .csv (UTF-8 или Windows-1251, разделитель «;», «,» или табуляция), до 10 МБ.',
        },
        domain: {
            type: 'string',
            example: 'april.bitrix24.ru',
            description: 'Домен портала Bitrix24.',
        },
        requesterUserId: {
            type: 'string',
            example: '447',
            description: 'Bitrix-id сотрудника, который загружает файл.',
        },
    },
    required: ['file', 'domain', 'requesterUserId'],
};
