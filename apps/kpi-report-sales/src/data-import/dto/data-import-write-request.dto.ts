import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import { IMPORT_COMPANY_ACTIONS, ImportCompanyAction } from '@lib/data-import';
import { DataImportActorRequestDto } from './data-import-request.dto';

/** Действия для новых компаний: дописывать некуда. */
export const DATA_IMPORT_NEW_COMPANY_ACTIONS = [
    'create',
    'skip',
] as const satisfies readonly ImportCompanyAction[];

export class DataImportCompanyActionDto {
    @ApiProperty({
        description:
            'Ключ компании загрузки (groupKey из предпросмотра и списка совпадений): inn:<ИНН> или title:<название>.',
        type: String,
        example: 'inn:7707083893',
    })
    @IsString()
    @IsNotEmpty()
    groupKey: string;

    @ApiProperty({
        description:
            'Что сделать с этой компанией: create — создать новую, merge — дописать пустые поля найденной компании портала (сумму — перезаписать итогом загрузки) и привязать к ней новых контактов, skip — пропустить.',
        enum: IMPORT_COMPANY_ACTIONS,
        example: 'skip',
    })
    @IsString()
    @IsIn(IMPORT_COMPANY_ACTIONS as unknown as string[])
    action: ImportCompanyAction;
}

export class DataImportWriteActionsDto {
    @ApiPropertyOptional({
        description:
            'Компании без совпадений с порталом: create — создать (по умолчанию), skip — пропустить.',
        enum: DATA_IMPORT_NEW_COMPANY_ACTIONS,
        default: 'create',
        example: 'create',
    })
    @IsOptional()
    @IsString()
    @IsIn(DATA_IMPORT_NEW_COMPANY_ACTIONS as unknown as string[])
    newCompanies?: ImportCompanyAction;

    @ApiPropertyOptional({
        description:
            'Компании, для которых нашлась компания портала: merge — дописать только пустые поля (сумма перезаписывается итогом загрузки) и привязать новых контактов (по умолчанию; совпало несколько — берётся найденная по ИНН, иначе первая по телефону, почте, названию), create — создать новую рядом, skip — пропустить.',
        enum: IMPORT_COMPANY_ACTIONS,
        default: 'merge',
        example: 'merge',
    })
    @IsOptional()
    @IsString()
    @IsIn(IMPORT_COMPANY_ACTIONS as unknown as string[])
    matchedCompanies?: ImportCompanyAction;

    @ApiPropertyOptional({
        description:
            'Точечные решения по компаниям — сильнее решений по группам.',
        type: [DataImportCompanyActionDto],
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DataImportCompanyActionDto)
    overrides?: DataImportCompanyActionDto[];
}

/** Запуск (или продолжение) записи загрузки в Битрикс. */
export class DataImportWriteStartRequestDto extends DataImportActorRequestDto {
    @ApiProperty({
        description:
            'Bitrix-id ответственных за новые компании: компании распределяются поровну по кругу, контакты идут за своей компанией. У дописываемых компаний ответственный не меняется.',
        type: [Number],
        example: [447, 512],
    })
    @IsArray()
    @ArrayMinSize(1)
    @ArrayMaxSize(100)
    @Type(() => Number)
    @IsInt({ each: true })
    @Min(1, { each: true })
    responsibleIds: number[];

    @ApiPropertyOptional({
        description:
            'Что делать с новыми компаниями и с совпавшими с порталом.',
        type: DataImportWriteActionsDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => DataImportWriteActionsDto)
    actions?: DataImportWriteActionsDto;

    @ApiPropertyOptional({
        description:
            'Id WS-подключения фронта: ему придут события записи (data-import:write:progress/done/error/cancelled). Все сотрудники портала получают их и в комнате data-import:<домен>.',
        type: String,
        example: 'f3Jk2Lm9Qw',
    })
    @IsOptional()
    @IsString()
    socketId?: string;
}

/** Откат загрузки. */
export class DataImportRollbackRequestDto extends DataImportActorRequestDto {
    @ApiPropertyOptional({
        description:
            'Id WS-подключения фронта для событий data-import:rollback:progress/done/error.',
        type: String,
        example: 'f3Jk2Lm9Qw',
    })
    @IsOptional()
    @IsString()
    socketId?: string;
}

/** Список загрузок портала. */
export class DataImportListQueryDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24: отдаются все загрузки этого портала.',
        type: String,
        example: 'april.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;
}
