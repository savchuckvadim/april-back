import { ApiProperty } from '@nestjs/swagger';
import {
    DataImportCompanyIssue,
    DataImportRollbackSummary,
    DataImportWriteProgress,
    DataImportWriteSummary,
} from '../write/data-import-write.types';

export const DATA_IMPORT_WRITE_PHASES = ['write', 'rollback'] as const;

export class DataImportCompanyIssueDto implements DataImportCompanyIssue {
    @ApiProperty({
        description: 'Ключ компании загрузки.',
        type: String,
        example: 'inn:7707083893',
    })
    groupKey: string;

    @ApiProperty({
        description: 'Название компании из файла.',
        type: String,
        example: 'ООО Ромашка',
    })
    title: string;

    @ApiProperty({
        description: 'Строки файла компании.',
        type: [Number],
        example: [2, 3],
    })
    rowNumbers: number[];

    @ApiProperty({
        description: 'Что случилось — текстом для человека.',
        type: String,
        example: 'Контакт (строка 3): Не заполнено обязательное поле «Имя»',
    })
    message: string;
}

export class DataImportWriteProgressDto implements DataImportWriteProgress {
    @ApiProperty({
        description: 'write — запись, rollback — откат.',
        enum: DATA_IMPORT_WRITE_PHASES,
        example: 'write',
    })
    phase: 'write' | 'rollback';

    @ApiProperty({
        description: 'Готовность, 0–100.',
        type: Number,
        example: 40,
    })
    percent: number;

    @ApiProperty({
        description: 'Обработано: компаний при записи, сущностей при откате.',
        type: Number,
        example: 48,
    })
    done: number;

    @ApiProperty({
        description: 'Всего (компаний или сущностей).',
        type: Number,
        example: 120,
    })
    total: number;

    @ApiProperty({
        description: 'Компаний создано.',
        type: Number,
        example: 30,
    })
    created: number;

    @ApiProperty({
        description: 'Компаний портала дописано.',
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
        example: 3,
    })
    failed: number;

    @ApiProperty({
        description: 'HTTP-запросов к порталу за прогон.',
        type: Number,
        example: 12,
    })
    requests: number;

    @ApiProperty({
        description: 'Время отметки (ISO).',
        type: String,
        example: '2026-12-11T10:00:00.000Z',
    })
    updatedAt: string;
}

export class DataImportWriteSummaryDto implements DataImportWriteSummary {
    @ApiProperty({
        description: 'Компаний в загрузке.',
        type: Number,
        example: 120,
    })
    companies: number;

    @ApiProperty({
        description: 'Создано новых компаний.',
        type: Number,
        example: 80,
    })
    created: number;

    @ApiProperty({
        description:
            'Дописано компаний портала (пустые поля; сумма — перезаписана).',
        type: Number,
        example: 30,
    })
    merged: number;

    @ApiProperty({
        description: 'Пропущено по выбору.',
        type: Number,
        example: 7,
    })
    skipped: number;

    @ApiProperty({
        description: 'Не записано из-за ошибок (в последнем запуске).',
        type: Number,
        example: 3,
    })
    failed: number;

    @ApiProperty({
        description: 'Создано контактов.',
        type: Number,
        example: 190,
    })
    contactsCreated: number;

    @ApiProperty({
        description: 'Создано реквизитов.',
        type: Number,
        example: 70,
    })
    requisitesCreated: number;

    @ApiProperty({
        description: 'Ошибки по компаниям (до 500).',
        type: [DataImportCompanyIssueDto],
    })
    errors: DataImportCompanyIssueDto[];

    @ApiProperty({
        description:
            'Замечания по компаниям: несколько совпадений, «нет в списке» и т.п. (до 500).',
        type: [DataImportCompanyIssueDto],
    })
    warnings: DataImportCompanyIssueDto[];

    @ApiProperty({
        description:
            'Замечания к загрузке целиком: пропущенные колонки, шаблоны реквизитов, варианты списка.',
        type: [String],
        example: [
            '«Сумма»: поле не установлено на портале — колонка пропущена.',
        ],
    })
    preflightWarnings: string[];

    @ApiProperty({
        description:
            'Конкуренты, не найденные в словаре (записаны как «Другое»).',
        type: [String],
        example: ['Кодекс-Плюс'],
    })
    unrecognizedCompetitors: string[];

    @ApiProperty({
        description: 'Пояснение про откат.',
        type: String,
        example: 'Откат удаляет только созданное этой загрузкой…',
    })
    note: string;

    @ApiProperty({
        description: 'Начало записи (ISO).',
        type: String,
        example: '2026-12-11T10:00:00.000Z',
    })
    startedAt: string;

    @ApiProperty({
        description: 'Окончание последнего запуска (ISO); null — идёт.',
        type: String,
        nullable: true,
        example: null,
    })
    finishedAt: string | null;
}

export class DataImportRollbackSummaryDto implements DataImportRollbackSummary {
    @ApiProperty({
        description: 'Удалено контактов.',
        type: Number,
        example: 190,
    })
    contactsDeleted: number;

    @ApiProperty({
        description: 'Удалено компаний.',
        type: Number,
        example: 80,
    })
    companiesDeleted: number;

    @ApiProperty({
        description:
            'Удалено реквизитов, оставшихся без компании (с компанией они удаляются сами).',
        type: Number,
        example: 0,
    })
    requisitesDeleted: number;

    @ApiProperty({
        description: 'Ошибки удаления.',
        type: [String],
        example: [],
    })
    errors: string[];

    @ApiProperty({
        description:
            'Дописанные поля существующих компаний откат не возвращает.',
        type: String,
        example: 'Откат удаляет только созданное этой загрузкой…',
    })
    note: string;

    @ApiProperty({
        description: 'Окончание (ISO).',
        type: String,
        example: '2026-12-11T11:00:00.000Z',
    })
    finishedAt: string;
}

/** Запись и откат загрузки для интерфейса. */
export class DataImportWriteStateDto {
    @ApiProperty({
        description: 'Ход записи или отката; null — не запускались.',
        type: DataImportWriteProgressDto,
        nullable: true,
    })
    progress: DataImportWriteProgressDto | null;

    @ApiProperty({
        description: 'Итог записи; null — запись не запускалась.',
        type: DataImportWriteSummaryDto,
        nullable: true,
    })
    summary: DataImportWriteSummaryDto | null;

    @ApiProperty({
        description: 'Итог отката; null — откат не делали.',
        type: DataImportRollbackSummaryDto,
        nullable: true,
    })
    rollback: DataImportRollbackSummaryDto | null;
}
