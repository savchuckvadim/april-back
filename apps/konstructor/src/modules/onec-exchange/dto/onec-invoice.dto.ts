import { PageQueryDto, PageResultDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsISO8601,
    IsOptional,
    IsString,
    Min,
} from 'class-validator';
import {
    INVOICE_SET_KIND,
    INVOICE_STATUS,
    InvoiceSetKind,
    InvoiceStatus,
} from '@app/konstructor/modules/konstructor-invoice';

export class OnecInvoiceListQueryDto extends PageQueryDto {
    @ApiPropertyOptional({
        description: 'Счета, выданные начиная с этой даты',
        example: '2026-12-01',
    })
    @IsOptional()
    @IsISO8601()
    from?: string;

    @ApiPropertyOptional({ description: 'Сделка Битрикса' })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    dealId?: number;

    @ApiPropertyOptional({ description: 'ИНН клиента' })
    @IsOptional()
    @IsString()
    inn?: string;

    @ApiPropertyOptional({
        description: 'Тип клиента: fiz, ip, org, org_state, advokat',
    })
    @IsOptional()
    @IsString()
    clientType?: string;

    @ApiPropertyOptional({
        description: 'Номер счёта целиком',
        example: '112-551',
    })
    @IsOptional()
    @IsString()
    number?: string;

    @ApiPropertyOptional({
        description:
            'issued — выдан, paid — оплачен, cancelled — оплату отменили',
        enum: Object.values(INVOICE_STATUS),
    })
    @IsOptional()
    @IsIn(Object.values(INVOICE_STATUS))
    status?: InvoiceStatus;
}

export class OnecInvoiceRowDto {
    @ApiProperty() name!: string;
    @ApiProperty() quantity!: number;
    @ApiProperty() sum!: number;
}

export class OnecInvoiceDto {
    @ApiProperty({ description: 'Ключ счёта в журнале' })
    id!: string;

    @ApiProperty({ example: '112-551' })
    number!: string;

    @ApiProperty({ description: 'Дата выдачи, yyyy-MM-dd' })
    issuedAt!: string;

    @ApiProperty({ description: 'Сделка Битрикса' })
    dealId!: number;

    @ApiPropertyOptional({ nullable: true, description: 'Вариант комплекта' })
    variantSmartId!: number | null;

    @ApiPropertyOptional({ nullable: true })
    providerName!: string | null;

    @ApiPropertyOptional({ nullable: true })
    providerInn!: string | null;

    @ApiPropertyOptional({ nullable: true })
    clientInn!: string | null;

    @ApiPropertyOptional({ nullable: true })
    clientName!: string | null;

    @ApiPropertyOptional({
        nullable: true,
        description: 'Тип клиента: fiz, ip, org, org_state, advokat',
    })
    clientType!: string | null;

    @ApiProperty()
    sum!: number;

    @ApiProperty({ enum: Object.values(INVOICE_SET_KIND) })
    setKind!: InvoiceSetKind;

    @ApiPropertyOptional({ nullable: true })
    setIndex!: number | null;

    @ApiPropertyOptional({ nullable: true })
    complectTitle!: string | null;

    @ApiPropertyOptional({ nullable: true })
    contractType!: string | null;

    @ApiPropertyOptional({ nullable: true })
    supplyTitle!: string | null;

    @ApiProperty({ type: [OnecInvoiceRowDto] })
    rows!: OnecInvoiceRowDto[];

    @ApiPropertyOptional({
        nullable: true,
        description: 'Файл счёта на Диске Битрикса',
    })
    fileUrl!: string | null;

    @ApiProperty({ enum: Object.values(INVOICE_STATUS) })
    status!: InvoiceStatus;

    @ApiPropertyOptional({
        nullable: true,
        description: 'Дата оплаты, yyyy-MM-dd',
    })
    paidAt!: string | null;

    @ApiPropertyOptional({ nullable: true })
    paidSum!: number | null;
}

export class OnecInvoiceListDto extends PageResultDto {
    @ApiProperty({ type: [OnecInvoiceDto] })
    items!: OnecInvoiceDto[];
}
