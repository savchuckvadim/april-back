import { PageQueryDto, PageResultDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform, Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsIn,
    IsInt,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    ONEC_MAPPING_ENTITY,
    OnecMappingEntity,
} from '@app/konstructor/modules/onec-catalog';
import { OnecItemRefDto } from '@app/konstructor/modules/onec-exchange/dto/onec-invoice.dto';

/**
 * Флаг из query или multipart: строка 'false' не должна стать true (так её
 * превращает enableImplicitConversion). Как в catalog-table.
 */
const toBoolean = (): PropertyDecorator => {
    const transform = Transform(({ value }: { value: unknown }) => {
        if (typeof value === 'boolean') return value;
        if (typeof value === 'string') {
            return ['1', 'true', 'yes', 'да'].includes(value.toLowerCase());
        }
        return false;
    });
    const asString = Type(() => String);
    return (target, key) => {
        asString(target, key);
        transform(target, key);
    };
};

const ENTITY_TYPES = Object.values(ONEC_MAPPING_ENTITY);

/** Список элементов справочников 1С портала. */
export class AdminOnecCatalogQueryDto extends PageQueryDto {
    @ApiProperty({ description: 'Портал', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;

    @ApiPropertyOptional({ description: 'Справочник 1С', example: 'Комплекты' })
    @IsOptional()
    @IsString()
    catalog?: string;

    @ApiPropertyOptional({
        description: 'Подстрока имени, кода или guid',
        example: 'Бухгалтер',
    })
    @IsOptional()
    @IsString()
    search?: string;

    @ApiPropertyOptional({
        description: 'Показать и удалённые из выгрузки',
        example: false,
    })
    @IsOptional()
    @toBoolean()
    @IsBoolean()
    includeRemoved?: boolean;
}

/** Портал в query. */
export class AdminOnecPortalQueryDto {
    @ApiProperty({ description: 'Портал', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;
}

/** Элемент справочника 1С. */
export class AdminOnecCatalogItemDto {
    @ApiProperty({
        description: 'Ключ строки (uuid)',
        example: '6a0c1f0e-2b9d-4a51-9f1c-0f2e7a3b4c5d',
    })
    id!: string;
    @ApiProperty({ description: 'Справочник', example: 'Комплекты' })
    catalog!: string;
    @ApiProperty({
        description: 'Ключ: guid, у перечислений имя',
        example: '9cc435ba-0b41-11e9-9883-28c63f46030b',
    })
    itemKey!: string;
    @ApiPropertyOptional({
        type: String,
        nullable: true,
        example: '9cc435ba-0b41-11e9-9883-28c63f46030b',
    })
    guid!: string | null;
    @ApiPropertyOptional({ type: String, nullable: true, example: '1' }) code!:
        | string
        | null;
    @ApiProperty({ example: 'ГАРАНТ-Бухгалтер' }) name!: string;
    @ApiPropertyOptional({ type: String, nullable: true }) synonym!:
        | string
        | null;
    @ApiProperty({ description: 'Папка', example: false }) isFolder!: boolean;
    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'ИНН (организации)',
    })
    inn!: string | null;
    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'КПП (организации)',
    })
    kpp!: string | null;
    @ApiProperty({ description: 'Порядок в выгрузке', example: 0 })
    position!: number;
    @ApiProperty({ description: 'Нет в последней выгрузке', example: false })
    removed!: boolean;
}

export class AdminOnecCatalogListDto extends PageResultDto {
    @ApiProperty({ type: [AdminOnecCatalogItemDto] })
    items!: AdminOnecCatalogItemDto[];
}

/** Сводка справочника. */
export class AdminOnecCatalogSummaryDto {
    @ApiProperty({ example: 'Комплекты' }) catalog!: string;
    @ApiProperty({ example: 63 }) total!: number;
    @ApiProperty({ example: 0 }) removed!: number;
    @ApiProperty({ example: 0 }) folders!: number;
}

/** Загрузка выгрузки: портал и пробный прогон (multipart). */
export class AdminOnecCatalogImportDto {
    @ApiProperty({ description: 'Портал', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;

    @ApiPropertyOptional({
        description: 'Только отчёт, без записи',
        example: true,
    })
    @IsOptional()
    @toBoolean()
    @IsBoolean()
    dryRun?: boolean;
}

export class AdminOnecImportSectionDto {
    @ApiProperty({ example: 'размещение' }) catalog!: string;
    @ApiProperty({ example: 25 }) created!: number;
    @ApiProperty({ example: 4 }) updated!: number;
    @ApiProperty({ example: 4 }) removed!: number;
    @ApiProperty({ example: 0 }) restored!: number;
    @ApiProperty({ example: 51 }) unchanged!: number;
}

export class AdminOnecMovedMappingDto {
    @ApiProperty({ example: 'supply' }) entityType!: string;
    @ApiProperty({ example: 'internet_std' }) entityCode!: string;
    @ApiProperty({ example: 'размещение' }) catalog!: string;
    @ApiProperty({ example: '522214b4-bb61-11e9-9883-28c63f46030b' })
    fromKey!: string;
    @ApiProperty({ example: '045918fe-b6b6-11ef-9883-28c63f46030b' })
    toKey!: string;
    @ApiProperty({ example: 'интернет' }) name!: string;
}

/** Отчёт загрузки справочников. */
export class AdminOnecImportReportDto {
    @ApiProperty({ example: true }) dryRun!: boolean;
    @ApiProperty({ type: [AdminOnecImportSectionDto] })
    sections!: AdminOnecImportSectionDto[];
    @ApiProperty({
        description: 'Незнакомые ключи выгрузки: загружены как есть',
        type: [String],
    })
    unknownCatalogs!: string[];
    @ApiProperty({
        description: 'Пропущенные записи с причиной',
        type: [String],
    })
    skipped!: string[];
    @ApiProperty({
        description:
            'Соответствия, переехавшие на элемент с тем же кодом и именем, но новым guid',
        type: [AdminOnecMovedMappingDto],
    })
    movedMappings!: AdminOnecMovedMappingDto[];
}

/** Правка элемента руками. */
export class AdminOnecCatalogItemPatchDto {
    @ApiProperty({ description: 'Портал', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;

    @ApiPropertyOptional({ example: 'ГАРАНТ-Бухгалтер' })
    @IsOptional()
    @IsString()
    name?: string;

    @ApiPropertyOptional({ type: String, nullable: true, example: '1' })
    @IsOptional()
    @IsString()
    code?: string | null;

    @ApiPropertyOptional({
        description: 'Вернуть удалённый элемент',
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    restore?: boolean;
}

/** Строки соответствий типа. */
export class AdminOnecMappingsQueryDto extends AdminOnecPortalQueryDto {
    @ApiProperty({
        description:
            'Что сопоставляем: complect — комплект, supply — поставка (4 справочника), infoblock — блок, provider — наша организация, manager — менеджер, contract_kind — вид договора',
        enum: ENTITY_TYPES,
        example: 'complect',
    })
    @IsIn(ENTITY_TYPES)
    entityType!: OnecMappingEntity;
}

export class AdminOnecMappingCellDto {
    @ApiProperty({ description: 'Справочник 1С', example: 'Комплекты' })
    catalog!: string;
    @ApiPropertyOptional({ nullable: true, type: OnecItemRefDto })
    current!: OnecItemRefDto | null;
    @ApiPropertyOptional({ nullable: true, enum: ['auto', 'manual'] }) source!:
        | 'auto'
        | 'manual'
        | null;
    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'Подсказка автоподбора',
    })
    suggestion!: OnecItemRefDto | null;
}

export class AdminOnecMappingRowDto {
    @ApiProperty({ enum: ENTITY_TYPES }) entityType!: OnecMappingEntity;
    @ApiProperty({ description: 'Наш код', example: 'buh' })
    entityCode!: string;
    @ApiProperty({ description: 'Наше название', example: 'Гарант-Бухгалтер' })
    entityName!: string;
    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Подсказка: тип, ИНН, номер',
    })
    hint!: string | null;
    @ApiProperty({ type: [AdminOnecMappingCellDto] })
    cells!: AdminOnecMappingCellDto[];
}

export class AdminOnecMappingChangeDto {
    @ApiProperty({ description: 'Наш код', example: 'buh' })
    @IsString()
    entityCode!: string;

    @ApiProperty({ description: 'Справочник 1С', example: 'Комплекты' })
    @IsString()
    catalog!: string;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Элемент 1С; null — снять соответствие',
    })
    @IsOptional()
    @IsString()
    itemKey!: string | null;
}

/** Записать соответствия руками. */
export class AdminOnecMappingWriteDto extends AdminOnecMappingsQueryDto {
    @ApiProperty({ type: [AdminOnecMappingChangeDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => AdminOnecMappingChangeDto)
    changes!: AdminOnecMappingChangeDto[];
}

export class AdminOnecCountDto {
    @ApiProperty({ example: 12 }) count!: number;
}
