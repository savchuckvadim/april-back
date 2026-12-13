import { PageResultDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsISO8601, IsOptional, Min } from 'class-validator';
import {
    OnecInvoiceDto,
    OnecInvoiceListQueryDto,
} from '@app/konstructor/modules/onec-exchange/dto/onec-invoice.dto';

/** Фильтры списка выданных счетов портала в админке. */
export class AdminInvoicesQueryDto extends OnecInvoiceListQueryDto {
    @ApiProperty({ description: 'Портал, чьи счета нужны', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;

    @ApiPropertyOptional({
        description: 'Счета, выданные до этой даты включительно',
        example: '2026-12-31',
    })
    @IsOptional()
    @IsISO8601()
    to?: string;
}

/** Все счета сделки и итоги по ним. */
export class AdminInvoiceDealDto {
    @ApiProperty() dealId!: number;
    @ApiPropertyOptional({ type: String, nullable: true }) clientName!:
        | string
        | null;
    @ApiPropertyOptional({ type: String, nullable: true }) clientInn!:
        | string
        | null;
    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Тип клиента: fiz, ip, org, org_state, advokat',
    })
    clientType!: string | null;
    @ApiPropertyOptional({ type: String, nullable: true }) providerName!:
        | string
        | null;
    @ApiProperty({ description: 'Дата последнего счёта, yyyy-MM-dd' })
    lastIssuedAt!: string;
    @ApiProperty({ description: 'Сумма счетов сделки без отменённых' })
    totalSum!: number;
    @ApiProperty({ description: 'Сумма оплат по сделке' }) paidSum!: number;
    @ApiProperty() issuedCount!: number;
    @ApiProperty() paidCount!: number;
    @ApiProperty({ type: [OnecInvoiceDto] }) invoices!: OnecInvoiceDto[];
}

export class AdminInvoiceListDto extends PageResultDto {
    @ApiProperty({ type: [OnecInvoiceDto] })
    items!: OnecInvoiceDto[];
}

export class AdminInvoiceDealListDto extends PageResultDto {
    @ApiProperty({ type: [AdminInvoiceDealDto] })
    items!: AdminInvoiceDealDto[];
}
