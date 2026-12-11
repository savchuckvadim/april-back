import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
    ImportCompanyDuplicates,
    ImportDuplicatesFromImport,
    ImportDuplicatesSummary,
} from '@lib/data-import';
import {
    BULK_DUPLICATE_VIAS,
    BulkDuplicateEntityRef,
    BulkDuplicateEntityType,
    BulkDuplicateMatch,
    BulkDuplicateVia,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';

const ENTITY_TYPES = [
    DuplicateEntityType.COMPANY,
    DuplicateEntityType.CONTACT,
] as const satisfies readonly BulkDuplicateEntityType[];

export class DataImportEntityRefDto implements BulkDuplicateEntityRef {
    @ApiProperty({
        description: 'Тип сущности портала: компания или контакт.',
        enum: ENTITY_TYPES,
        example: 'COMPANY',
    })
    entityType: BulkDuplicateEntityType;

    @ApiProperty({
        description: 'ID сущности в Битриксе.',
        type: Number,
        example: 4512,
    })
    id: number;

    @ApiProperty({
        description:
            'Название компании или ФИО контакта; null — не удалось прочитать.',
        type: String,
        nullable: true,
        example: 'ООО «Ромашка»',
    })
    title: string | null;

    @ApiProperty({
        description: 'Bitrix-id ответственного; null — не указан.',
        type: Number,
        nullable: true,
        example: 17,
    })
    assignedById: number | null;

    @ApiPropertyOptional({
        description:
            'Номер загрузки, которой создана сущность (метка ORIGINATOR_ID = april-import); нет — создана не нашей загрузкой.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    createdByImport?: string;
}

export class DataImportDuplicateMatchDto
    extends DataImportEntityRefDto
    implements BulkDuplicateMatch
{
    @ApiProperty({
        description:
            'Признак, по которому совпало: ИНН, телефон, почта или точное название.',
        enum: BULK_DUPLICATE_VIAS,
        example: 'inn',
    })
    via: BulkDuplicateVia;

    @ApiProperty({
        description:
            'Значение из файла, которое совпало (ИНН, 10 цифр телефона, почта, название).',
        type: String,
        example: '7707083893',
    })
    value: string;

    @ApiProperty({
        description:
            'Где нашли на портале: RQ_INN (реквизит), UF_CRM_… (поле ИНН компании), findbycomm (телефон/почта), =TITLE (название).',
        type: String,
        example: 'RQ_INN',
    })
    source: string;

    @ApiPropertyOptional({
        description: 'Для контакта — его компания на портале.',
        type: [DataImportEntityRefDto],
    })
    companies?: DataImportEntityRefDto[];
}

export class DataImportCompanyDuplicatesDto implements ImportCompanyDuplicates {
    @ApiProperty({
        description: 'Ключ компании загрузки: inn:<ИНН> или title:<название>.',
        type: String,
        example: 'inn:7707083893',
    })
    groupKey: string;

    @ApiProperty({
        description: 'Строки файла, из которых собрана компания.',
        type: [Number],
        example: [2, 3],
    })
    rowNumbers: number[];

    @ApiProperty({
        description: 'Название компании из файла.',
        type: String,
        example: 'ООО «Ромашка»',
    })
    title: string;

    @ApiProperty({
        description: 'ИНН компании из файла; null — без ИНН.',
        type: String,
        nullable: true,
        example: '7707083893',
    })
    inn: string | null;

    @ApiProperty({
        description: 'Совпадения с сущностями портала.',
        type: [DataImportDuplicateMatchDto],
    })
    matches: DataImportDuplicateMatchDto[];
}

export class DataImportDuplicatesByViaDto
    implements Record<BulkDuplicateVia, number>
{
    @ApiProperty({
        description: 'Компаний загрузки с совпадением по ИНН.',
        type: Number,
        example: 12,
    })
    inn: number;

    @ApiProperty({
        description: 'Компаний загрузки с совпадением по телефону.',
        type: Number,
        example: 30,
    })
    phone: number;

    @ApiProperty({
        description: 'Компаний загрузки с совпадением по почте.',
        type: Number,
        example: 8,
    })
    email: number;

    @ApiProperty({
        description: 'Компаний загрузки с совпадением по точному названию.',
        type: Number,
        example: 5,
    })
    title: number;
}

export class DataImportFromImportDto implements ImportDuplicatesFromImport {
    @ApiProperty({
        description: 'Номер прошлой загрузки, чьи сущности нашлись.',
        type: String,
        example: '9f1c2e0b7a4d4e7f8a1b2c3d4e5f6a7b',
    })
    importId: string;

    @ApiProperty({
        description: 'Сколько совпадений пришлось на эту загрузку.',
        type: Number,
        example: 4,
    })
    matches: number;
}

export class DataImportFromImportsDto {
    @ApiProperty({
        description:
            'Компаний загрузки, совпавших с сущностями, ранее созданными нашей загрузкой.',
        type: Number,
        example: 3,
    })
    companies: number;

    @ApiProperty({
        description: 'Совпадений с такими сущностями.',
        type: Number,
        example: 4,
    })
    matches: number;

    @ApiProperty({
        description: 'Какими загрузками созданы, по убыванию числа совпадений.',
        type: [DataImportFromImportDto],
    })
    imports: DataImportFromImportDto[];
}

export class DataImportDuplicatesSummaryDto implements ImportDuplicatesSummary {
    @ApiProperty({
        description: 'Компаний в загрузке.',
        type: Number,
        example: 120,
    })
    companies: number;

    @ApiProperty({
        description: 'Компаний без единого совпадения — будут созданы.',
        type: Number,
        example: 80,
    })
    newCompanies: number;

    @ApiProperty({
        description: 'Компаний хотя бы с одним совпадением.',
        type: Number,
        example: 40,
    })
    withMatches: number;

    @ApiProperty({
        description:
            'Разбивка компаний с совпадениями по признакам (одна компания может быть в нескольких).',
        type: DataImportDuplicatesByViaDto,
    })
    byVia: DataImportDuplicatesByViaDto;

    @ApiProperty({
        description: 'Совпадений всего.',
        type: Number,
        example: 61,
    })
    matches: number;

    @ApiProperty({
        description:
            'Совпадения с сущностями, ранее созданными нашей загрузкой.',
        type: DataImportFromImportsDto,
    })
    fromImports: DataImportFromImportsDto;

    @ApiProperty({
        description: 'Команд Битрикса за проверку.',
        type: Number,
        example: 410,
    })
    commands: number;

    @ApiProperty({
        description: 'HTTP-запросов к порталу за проверку.',
        type: Number,
        example: 9,
    })
    requests: number;

    @ApiProperty({
        description: 'Длительность проверки, мс.',
        type: Number,
        example: 41000,
    })
    durationMs: number;

    @ApiProperty({
        description:
            'Предупреждения: ошибки отдельных команд, слишком частые значения.',
        type: [String],
        example: [],
    })
    warnings: string[];
}
