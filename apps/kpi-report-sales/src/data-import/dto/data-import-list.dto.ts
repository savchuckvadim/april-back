import { ApiProperty } from '@nestjs/swagger';
import {
    DATA_IMPORT_STATUSES,
    DataImportStatus,
} from '../constants/data-import.const';
import {
    DataImportStatusResponseDto,
    DataImportTotalsShortDto,
} from './data-import-session.dto';

/** Одна загрузка в списке загрузок портала. */
export class DataImportListItemDto {
    @ApiProperty({
        description: 'Номер загрузки.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    importId: string;

    @ApiProperty({
        description: 'Имя файла.',
        type: String,
        example: 'Клиенты.xlsx',
    })
    fileName: string;

    @ApiProperty({
        description: 'Bitrix-id загрузившего файл.',
        type: String,
        example: '447',
    })
    createdByUserId: string;

    @ApiProperty({
        description:
            'Bitrix-id запустившего запись; null — запись не запускали.',
        type: String,
        nullable: true,
        example: '447',
    })
    writeStartedByUserId: string | null;

    @ApiProperty({
        description: 'Время загрузки файла (ISO).',
        type: String,
        example: '2026-12-11T09:30:00.000Z',
    })
    createdAt: string;

    @ApiProperty({
        description: 'Время последней смены состояния (ISO).',
        type: String,
        example: '2026-12-11T10:30:00.000Z',
    })
    updatedAt: string;

    @ApiProperty({
        description: 'Состояние загрузки (см. GET data-import/:importId).',
        enum: DATA_IMPORT_STATUSES,
        example: 'write_running',
    })
    status: DataImportStatus;

    @ApiProperty({
        description: 'Сколько строк, компаний и контактов.',
        type: DataImportTotalsShortDto,
    })
    totals: DataImportTotalsShortDto;

    @ApiProperty({
        description:
            'Готовность записи или отката, 0–100; null — не запускались.',
        type: Number,
        nullable: true,
        example: 40,
    })
    percent: number | null;

    @ApiProperty({
        description: 'Компаний создано (итог записи).',
        type: Number,
        example: 30,
    })
    created: number;

    @ApiProperty({
        description: 'Компаний дописано.',
        type: Number,
        example: 10,
    })
    merged: number;

    @ApiProperty({
        description: 'Компаний пропущено.',
        type: Number,
        example: 5,
    })
    skipped: number;

    @ApiProperty({
        description: 'Компаний с ошибкой.',
        type: Number,
        example: 1,
    })
    failed: number;

    @ApiProperty({
        description: 'Ошибка последнего прогона; null — нет.',
        type: String,
        nullable: true,
        example: null,
    })
    error: string | null;
}

export class DataImportListResponseDto {
    @ApiProperty({
        description:
            'Загрузки портала (до 100), новые первыми. Видят все сотрудники портала.',
        type: [DataImportListItemDto],
    })
    items: DataImportListItemDto[];
}

/** Ответ запуска записи: состояние и замечания preflight. */
export class DataImportWriteStartResponseDto {
    @ApiProperty({
        description: 'Состояние загрузки после постановки в очередь.',
        type: DataImportStatusResponseDto,
    })
    status: DataImportStatusResponseDto;

    @ApiProperty({
        description:
            'Замечания preflight: какие колонки пропустятся (поля нет на портале или другого типа), нет шаблона реквизитов, варианты, которых нет в списке. Запись при этом запускается.',
        type: [String],
        example: [
            '«Сумма»: поле не установлено на портале — колонка пропущена.',
        ],
    })
    warnings: string[];
}

/** Проверка перед записью (до запуска): замечания preflight. */
export class DataImportPreflightResponseDto {
    @ApiProperty({
        description:
            'Замечания проверки перед записью: какие колонки пропустятся (поля нет на портале или другого типа), нет шаблона реквизитов, варианты, которых нет в списке. Пустой список — всё запишется. Портал не ответил — одно замечание об этом. Запись они не запрещают.',
        type: [String],
        example: [
            '«Сумма»: поле не установлено на портале — колонка пропущена.',
        ],
    })
    warnings: string[];
}
