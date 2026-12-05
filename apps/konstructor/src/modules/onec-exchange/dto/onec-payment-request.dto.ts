import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsIn,
    IsInt,
    IsISO8601,
    IsNotEmpty,
    IsNumber,
    IsOptional,
    IsString,
    Max,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecPaymentState,
    OnecPaymentStatus,
} from '../type/onec-payment.type';

/** Счёт 1С, который закрывает поступление (как его шлёт модуль 1С). */
export class OnecPaymentInvoiceDto {
    @ApiPropertyOptional({ description: 'GUID счёта в 1С' })
    @IsOptional()
    @IsString()
    onecId?: string;

    @ApiPropertyOptional({
        description: 'Наш ключ счёта, если 1С его знает; сейчас пусто',
    })
    @IsOptional()
    @IsString()
    externalInvoiceId?: string;

    @ApiPropertyOptional({
        description: 'Номер счёта: если бухгалтер вводит счёт с нашим номером',
        example: '112-551',
    })
    @IsOptional()
    @IsString()
    number?: string;

    @ApiPropertyOptional({ description: 'Дата счёта', example: '2026-12-01' })
    @IsOptional()
    @IsString()
    date?: string;

    @ApiPropertyOptional({ description: 'Сумма по счёту', example: 45000 })
    @IsOptional()
    @IsNumber()
    sum?: number;
}

/** Поступление из 1С: проведено или отменено. Формат модуля бухгалтера. */
export class OnecPaymentRequestDto {
    @ApiProperty({ description: 'GUID документа поступления в 1С' })
    @IsString()
    @IsNotEmpty()
    paymentId!: string;

    @ApiProperty({
        description: 'paid — поступление проведено, cancelled — отменено',
        enum: Object.values(ONEC_PAYMENT_STATUS),
    })
    @IsIn(Object.values(ONEC_PAYMENT_STATUS))
    status!: OnecPaymentStatus;

    @ApiPropertyOptional({ description: 'Номер поступления в 1С' })
    @IsOptional()
    @IsString()
    number?: string;

    @ApiPropertyOptional({
        description: 'Дата поступления',
        example: '2026-12-05',
    })
    @IsOptional()
    @IsString()
    date?: string;

    @ApiPropertyOptional({
        description: 'ИНН плательщика',
        example: '7707083893',
    })
    @IsOptional()
    @IsString()
    inn?: string;

    @ApiProperty({ description: 'Сумма поступления', example: 45000 })
    @IsNumber()
    sum!: number;

    @ApiPropertyOptional({
        description:
            'Назначение платежа: из него берётся номер нашего счёта («№ 112-551»)',
    })
    @IsOptional()
    @IsString()
    purpose?: string;

    @ApiPropertyOptional({
        description:
            'ИНН нашей организации-получателя: по нему выбирается поставщик',
    })
    @IsOptional()
    @IsString()
    orgInn?: string;

    @ApiPropertyOptional({ type: [OnecPaymentInvoiceDto] })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => OnecPaymentInvoiceDto)
    invoices?: OnecPaymentInvoiceDto[];
}

/** Фильтр списка операций. */
export class OnecPaymentListQueryDto {
    @ApiPropertyOptional({
        description: 'Операции, принятые начиная с этого момента',
        example: '2026-12-01',
    })
    @IsOptional()
    @IsISO8601()
    from?: string;

    @ApiPropertyOptional({
        description: 'Только в этом состоянии',
        enum: Object.values(ONEC_PAYMENT_STATE),
    })
    @IsOptional()
    @IsIn(Object.values(ONEC_PAYMENT_STATE))
    state?: OnecPaymentState;

    @ApiPropertyOptional({
        description: 'Сколько последних операций вернуть (1–500)',
        default: 100,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    @Max(500)
    limit?: number;
}
