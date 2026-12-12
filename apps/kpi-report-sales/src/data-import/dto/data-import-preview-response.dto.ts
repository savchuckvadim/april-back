import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IMPORT_COLUMN_KEYS,
    IMPORT_FILE_FORMATS,
    IMPORT_ISSUE_LEVELS,
    ImportColumnKey,
    ImportFileFormat,
    ImportIssueLevel,
    ImportPreview,
    ImportPreviewColumn,
    ImportPreviewColumns,
    ImportPreviewRequisites,
    ImportPreviewTotals,
    ImportRowIssue,
} from '@lib/data-import';
import { DataImportCompanyDto } from './data-import-company.dto';
import { DataImportCompetitorsDto } from './data-import-competitors.dto';

export class DataImportTotalsDto implements ImportPreviewTotals {
    @ApiProperty({
        description: 'Строк с данными в файле (без заголовка и пустых строк).',
        type: Number,
        example: 49,
    })
    rows: number;

    @ApiProperty({
        description: 'Строк, которые не загрузим: нет названия компании.',
        type: Number,
        example: 0,
    })
    skippedRows: number;

    @ApiProperty({
        description: 'Компаний после склейки строк по ИНН или названию.',
        type: Number,
        example: 47,
    })
    companies: number;

    @ApiProperty({
        description: 'Контактов после склейки по мобильному или почте.',
        type: Number,
        example: 48,
    })
    contacts: number;

    @ApiProperty({
        description: 'Строк хотя бы с одной ошибкой (например, неверный ИНН).',
        type: Number,
        example: 1,
    })
    rowsWithErrors: number;

    @ApiProperty({
        description: 'Строк хотя бы с одним предупреждением.',
        type: Number,
        example: 3,
    })
    rowsWithWarnings: number;
}

export class DataImportRequisitesDto implements ImportPreviewRequisites {
    @ApiProperty({
        description: 'Будет создано реквизитов «Организация» (ИНН 10 цифр).',
        type: Number,
        example: 30,
    })
    organization: number;

    @ApiProperty({
        description: 'Будет создано реквизитов «ИП» (ИНН 12 цифр).',
        type: Number,
        example: 10,
    })
    ip: number;

    @ApiProperty({
        description: 'Из созданных реквизитов — без юр. адреса (только ИНН).',
        type: Number,
        example: 5,
    })
    withoutAddress: number;

    @ApiProperty({
        description: 'Компаний без валидного ИНН.',
        type: Number,
        example: 2,
    })
    withoutInn: number;
}

export class DataImportColumnDto implements ImportPreviewColumn {
    @ApiProperty({
        description: 'Заголовок колонки как в файле.',
        type: String,
        example: 'Контактное лицо',
    })
    header: string;

    @ApiProperty({
        description: 'Ключ колонки импорта, которой соответствует заголовок.',
        type: String,
        enum: IMPORT_COLUMN_KEYS,
        example: 'fullName',
    })
    key: ImportColumnKey;

    @ApiProperty({
        description: 'Название колонки импорта для людей (как в шаблоне).',
        type: String,
        example: 'ФИО специалиста',
    })
    title: string;

    @ApiPropertyOptional({
        description:
            'Сколько строк файла с непустой ячейкой в этой колонке (считается по колонке файла, а не по колонке импорта). Нет — предпросмотр сохранён до 13.12.2026.',
        type: Number,
        example: 47,
    })
    filledRows?: number;
}

export class DataImportColumnsDto implements ImportPreviewColumns {
    @ApiProperty({
        description: 'Распознанные колонки файла.',
        type: [DataImportColumnDto],
    })
    recognized: DataImportColumnDto[];

    @ApiProperty({
        description:
            'Нераспознанные заголовки: эти колонки не загрузим. Не ошибка.',
        type: [String],
        example: ['Ответственный', 'Стадия'],
    })
    unrecognized: string[];

    @ApiProperty({
        description:
            'Замечания к колонкам файла целиком (повтор колонки и т.п.).',
        type: [String],
        example: [],
    })
    warnings: string[];
}

export class DataImportRowIssueDto implements ImportRowIssue {
    @ApiProperty({
        description: 'Номер строки как в файле (заголовок — строка 1).',
        type: Number,
        example: 7,
    })
    rowNumber: number;

    @ApiProperty({
        description:
            'error — значение не годится (строку или поле не загрузим), warning — загрузим с оговоркой.',
        type: String,
        enum: IMPORT_ISSUE_LEVELS,
        example: 'error',
    })
    level: ImportIssueLevel;

    @ApiProperty({
        description: 'Текст замечания для человека, по-русски.',
        type: String,
        example:
            'ИНН «1234567890» неверный: не сходится контрольная сумма — вероятно, опечатка.',
    })
    message: string;
}

/** Ответ предпросмотра загрузки. */
export class DataImportPreviewResponseDto implements ImportPreview {
    @ApiProperty({
        description: 'Формат файла.',
        type: String,
        enum: IMPORT_FILE_FORMATS,
        example: 'csv',
    })
    format: ImportFileFormat;

    @ApiProperty({
        description:
            'Главные числа: строки, компании, контакты, строки с замечаниями.',
        type: DataImportTotalsDto,
    })
    totals: DataImportTotalsDto;

    @ApiProperty({
        description: 'Реквизиты по типам.',
        type: DataImportRequisitesDto,
    })
    requisites: DataImportRequisitesDto;

    @ApiProperty({
        description: 'Распознанные и нераспознанные колонки файла.',
        type: DataImportColumnsDto,
    })
    columns: DataImportColumnsDto;

    @ApiProperty({
        description: 'Сводка по конкурентам.',
        type: DataImportCompetitorsDto,
    })
    competitors: DataImportCompetitorsDto;

    @ApiProperty({
        description: 'Все замечания по строкам, по возрастанию номера строки.',
        type: [DataImportRowIssueDto],
    })
    issues: DataImportRowIssueDto[];

    @ApiProperty({
        description:
            'Первые компании для показа (не больше 50) — с контактами.',
        type: [DataImportCompanyDto],
    })
    companies: DataImportCompanyDto[];
}
