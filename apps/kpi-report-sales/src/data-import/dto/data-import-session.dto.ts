import { ApiProperty } from '@nestjs/swagger';
import {
    BULK_DUPLICATE_PHASES,
    BulkDuplicatePhase,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import {
    DATA_IMPORT_STATUSES,
    DataImportStatus,
} from '../constants/data-import.const';
import type { DataImportProgress } from '../session/data-import-session.types';
import {
    DataImportCompanyDuplicatesDto,
    DataImportDuplicatesSummaryDto,
} from './data-import-duplicates.dto';
import { DataImportWriteStateDto } from './data-import-write-state.dto';

export {
    DataImportPreviousUploadDto,
    DataImportUploadResponseDto,
} from './data-import-upload-response.dto';

export class DataImportProgressDto implements DataImportProgress {
    @ApiProperty({
        description:
            'Фаза проверки: search — поиск, split — уточнение частых значений, enrich — названия найденного, companies — компании контактов.',
        enum: BULK_DUPLICATE_PHASES,
        example: 'search',
    })
    phase: BulkDuplicatePhase;

    @ApiProperty({
        description: 'Готовность всей проверки, 0–100.',
        type: Number,
        example: 42,
    })
    percent: number;

    @ApiProperty({
        description: 'Команд фазы отправлено.',
        type: Number,
        example: 150,
    })
    done: number;

    @ApiProperty({
        description: 'Команд в фазе всего.',
        type: Number,
        example: 400,
    })
    total: number;

    @ApiProperty({
        description: 'Компаний в проверке.',
        type: Number,
        example: 120,
    })
    companies: number;

    @ApiProperty({
        description: 'HTTP-запросов к порталу с начала проверки.',
        type: Number,
        example: 3,
    })
    requests: number;

    @ApiProperty({
        description: 'Время отметки (ISO).',
        type: String,
        example: '2026-12-11T09:31:00.000Z',
    })
    updatedAt: string;
}

export class DataImportTotalsShortDto {
    @ApiProperty({
        description: 'Строк с данными в файле.',
        type: Number,
        example: 250,
    })
    rows: number;

    @ApiProperty({
        description: 'Компаний после склейки строк.',
        type: Number,
        example: 120,
    })
    companies: number;

    @ApiProperty({ description: 'Контактов.', type: Number, example: 230 })
    contacts: number;
}

export class DataImportSessionDto {
    @ApiProperty({
        description: 'Номер загрузки.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    importId: string;

    @ApiProperty({
        description: 'Домен портала.',
        type: String,
        example: 'april.bitrix24.ru',
    })
    domain: string;

    @ApiProperty({
        description: 'Bitrix-id сотрудника, загрузившего файл.',
        type: String,
        example: '447',
    })
    createdByUserId: string;

    @ApiProperty({
        description: 'Имя файла.',
        type: String,
        example: 'Клиенты.xlsx',
    })
    fileName: string;

    @ApiProperty({
        description: 'Размер файла, байт.',
        type: Number,
        example: 51200,
    })
    fileSize: number;

    @ApiProperty({
        description: 'Время загрузки (ISO).',
        type: String,
        example: '2026-12-11T09:30:00.000Z',
    })
    createdAt: string;

    @ApiProperty({
        description: 'Сколько строк, компаний и контактов в загрузке.',
        type: DataImportTotalsShortDto,
    })
    totals: DataImportTotalsShortDto;

    @ApiProperty({
        description:
            'Состояние: uploaded — загружено; duplicates_queued/running/done/failed — проверка дублей ждёт очереди, идёт, готова, упала; cancelled — проверка остановлена; write_queued/running/done/failed/cancelled — запись в Битрикс ждёт, идёт, готова, прервалась, остановлена (failed и cancelled можно продолжить); rollback_queued/running/done/failed — откат.',
        enum: DATA_IMPORT_STATUSES,
        example: 'duplicates_running',
    })
    status: DataImportStatus;

    @ApiProperty({
        description: 'Время последней смены состояния (ISO).',
        type: String,
        example: '2026-12-11T09:31:00.000Z',
    })
    updatedAt: string;

    @ApiProperty({
        description:
            'Bitrix-id сотрудника, запустившего проверку дублей; null — не запускали.',
        type: String,
        nullable: true,
        example: '447',
    })
    duplicatesStartedByUserId: string | null;

    @ApiProperty({
        description:
            'Bitrix-id сотрудника, запустившего (или продолжившего) запись; null — не запускали.',
        type: String,
        nullable: true,
        example: '447',
    })
    writeStartedByUserId: string | null;

    @ApiProperty({
        description:
            'Bitrix-id сотрудника, запустившего откат; null — не запускали.',
        type: String,
        nullable: true,
        example: null,
    })
    rollbackStartedByUserId: string | null;

    @ApiProperty({
        description: 'Итог проверки дублей; null — проверка не завершена.',
        type: DataImportDuplicatesSummaryDto,
        nullable: true,
    })
    duplicates: DataImportDuplicatesSummaryDto | null;

    @ApiProperty({
        description: 'Текст ошибки последней проверки; null — ошибок нет.',
        type: String,
        nullable: true,
        example: null,
    })
    error: string | null;
}

export class DataImportDuplicatesPageDto {
    @ApiProperty({
        description: 'Компаний с совпадениями всего.',
        type: Number,
        example: 40,
    })
    total: number;

    @ApiProperty({
        description: 'С какой компании отдан список.',
        type: Number,
        example: 0,
    })
    offset: number;

    @ApiProperty({
        description: 'Сколько компаний запрошено.',
        type: Number,
        example: 100,
    })
    limit: number;

    @ApiProperty({
        description: 'Компании загрузки с совпадениями, в порядке файла.',
        type: [DataImportCompanyDuplicatesDto],
    })
    companies: DataImportCompanyDuplicatesDto[];
}

/** Состояние загрузки для интерфейса. */
export class DataImportStatusResponseDto {
    @ApiProperty({
        description: 'Сессия загрузки.',
        type: DataImportSessionDto,
    })
    session: DataImportSessionDto;

    @ApiProperty({
        description: 'Ход проверки дублей; null — не запускалась.',
        type: DataImportProgressDto,
        nullable: true,
    })
    progress: DataImportProgressDto | null;

    @ApiProperty({
        description:
            'Список совпадений по компаниям (страница); null — проверка не готова.',
        type: DataImportDuplicatesPageDto,
        nullable: true,
    })
    duplicates: DataImportDuplicatesPageDto | null;

    @ApiProperty({
        description: 'Запись в Битрикс и откат: ход и итоги.',
        type: DataImportWriteStateDto,
    })
    write: DataImportWriteStateDto;
}
