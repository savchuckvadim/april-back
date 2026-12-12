import { ApiProperty } from '@nestjs/swagger';
import type {
    ImportDuplicatesFromImport,
    ImportDuplicatesSummary,
} from '@lib/data-import';
import { BulkDuplicateVia } from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';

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
