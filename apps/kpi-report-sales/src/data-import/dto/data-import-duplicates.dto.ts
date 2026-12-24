import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
    ImportCompanyDuplicatesView,
    ImportMergeContactRef,
    ImportMergeTarget,
} from '@lib/data-import';
import {
    BULK_DUPLICATE_VIAS,
    BulkDuplicateEntityRef,
    BulkDuplicateEntityType,
    BulkDuplicateMatch,
    BulkDuplicateVia,
} from '@lib/portal-lib/pbx-duplicate/bulk/bulk-duplicate.types';
import { DuplicateEntityType } from '@lib/portal-lib/pbx-duplicate/type/duplicate.type';

export {
    DataImportDuplicatesByViaDto,
    DataImportDuplicatesSummaryDto,
    DataImportFromImportDto,
    DataImportFromImportsDto,
} from './data-import-duplicates-summary.dto';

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
        example: '7700000009',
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

export class DataImportMergeContactDto implements ImportMergeContactRef {
    @ApiProperty({
        description: 'ID совпавшего контакта в Битриксе.',
        type: Number,
        example: 309843,
    })
    id: number;

    @ApiProperty({
        description: 'ФИО контакта; null — не удалось прочитать.',
        type: String,
        nullable: true,
        example: 'Петрова Анна',
    })
    title: string | null;
}

export class DataImportMergeTargetDto implements ImportMergeTarget {
    @ApiProperty({
        description:
            'ID компании портала, в которую запись допишет пустые поля, перезапишет сумму (если она есть в файле) и привяжет контакты.',
        type: Number,
        example: 188287,
    })
    companyId: number;

    @ApiProperty({
        description:
            'Признак, по которому нашлась эта компания. Из нескольких компаний выбирается первая по порядку: ИНН, телефон, почта, название.',
        enum: BULK_DUPLICATE_VIAS,
        example: 'inn',
    })
    via: BulkDuplicateVia;

    @ApiProperty({
        description: 'Название компании портала; null — не удалось прочитать.',
        type: String,
        nullable: true,
        example: 'ООО «Ромашка»',
    })
    title: string | null;

    @ApiProperty({
        description:
            'Компания нашлась как компания совпавшего контакта — этот контакт; совпала сама компания — null.',
        type: DataImportMergeContactDto,
        nullable: true,
    })
    contact: DataImportMergeContactDto | null;

    @ApiProperty({
        description:
            'Сколько разных компаний портала подходят (больше одной — выбрана первая по порядку признаков).',
        type: Number,
        example: 1,
    })
    candidates: number;
}

export class DataImportCompanyDuplicatesDto
    implements ImportCompanyDuplicatesView
{
    @ApiProperty({
        description: 'Ключ компании загрузки: inn:<ИНН> или title:<название>.',
        type: String,
        example: 'inn:7700000009',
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
        example: '7700000009',
    })
    inn: string | null;

    @ApiProperty({
        description: 'Совпадения с сущностями портала.',
        type: [DataImportDuplicateMatchDto],
    })
    matches: DataImportDuplicateMatchDto[];

    @ApiProperty({
        description:
            'Куда допишем компанию при решении «Дописать» (та же компания, что выберет запись). null — дописать некуда: совпали только контакты без компании, запись создаст новую компанию (или пропустит — по решению для новых).',
        type: DataImportMergeTargetDto,
        nullable: true,
    })
    mergeTarget: DataImportMergeTargetDto | null;
}
