import { ApiProperty } from '@nestjs/swagger';
import type { DataImportPreviousUpload } from '../session/data-import-session.types';
import { DataImportPreviewResponseDto } from './data-import-preview-response.dto';

export class DataImportPreviousUploadDto implements DataImportPreviousUpload {
    @ApiProperty({
        description: 'Номер прошлой загрузки того же файла.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    importId: string;

    @ApiProperty({
        description: 'Когда загружали (ISO).',
        type: String,
        example: '2026-12-11T09:30:00.000Z',
    })
    uploadedAt: string;

    @ApiProperty({
        description: 'Имя файла той загрузки.',
        type: String,
        example: 'Клиенты.xlsx',
    })
    fileName: string;

    @ApiProperty({
        description: 'Bitrix-id сотрудника, загрузившего файл.',
        type: String,
        example: '447',
    })
    uploadedByUserId: string;
}

/** Ответ загрузки файла: предпросмотр + номер загрузки. */
export class DataImportUploadResponseDto extends DataImportPreviewResponseDto {
    @ApiProperty({
        description:
            'Номер загрузки: по нему проверка дублей, статус и (дальше) запись. Хранится 7 дней.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    importId: string;

    @ApiProperty({
        description:
            'Этот же файл (по содержимому) уже загружали на портал: когда, кем, номер загрузки. null — впервые.',
        type: DataImportPreviousUploadDto,
        nullable: true,
    })
    previousUpload: DataImportPreviousUploadDto | null;
}

/** Предпросмотр сохранённой загрузки (повторное открытие): как при загрузке файла + номер. */
export class DataImportSavedPreviewResponseDto extends DataImportPreviewResponseDto {
    @ApiProperty({
        description: 'Номер загрузки, к которой относится предпросмотр.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    importId: string;
}
