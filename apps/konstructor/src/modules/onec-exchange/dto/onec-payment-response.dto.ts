import { PageResultDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecMatchType,
    OnecPaymentState,
    OnecPaymentStatus,
} from '../type/onec-payment.type';

/** Счёт, который нашла оплата. */
export class OnecMatchedInvoiceDto {
    @ApiProperty({ description: 'Ключ счёта в журнале' })
    id!: string;

    @ApiProperty({ description: 'Номер счёта', example: '112-551' })
    number!: string;

    @ApiProperty({ description: 'Сделка Битрикса' })
    dealId!: number;

    @ApiProperty({ description: 'Сумма счёта' })
    sum!: number;
}

/** Операция оплаты: что 1С видит сразу после отправки и при опросе. */
export class OnecPaymentOperationDto {
    @ApiProperty({
        description: 'Номер операции: по нему 1С опрашивает результат',
    })
    operationId!: string;

    @ApiProperty({ description: 'GUID документа поступления в 1С' })
    paymentId!: string;

    @ApiProperty({ enum: Object.values(ONEC_PAYMENT_STATUS) })
    status!: OnecPaymentStatus;

    @ApiProperty({
        description:
            'queued — ждёт обработки; matched — счёт найден; unmatched — счёт не найден, разбор в админке; resolved — привязан руками; failed — обработка упала',
        enum: Object.values(ONEC_PAYMENT_STATE),
    })
    state!: OnecPaymentState;

    @ApiPropertyOptional({
        enum: Object.values(ONEC_MATCH_TYPE),
        nullable: true,
    })
    matchType!: OnecMatchType | null;

    @ApiPropertyOptional({ type: OnecMatchedInvoiceDto, nullable: true })
    invoice!: OnecMatchedInvoiceDto | null;

    @ApiPropertyOptional({
        description: 'Почему обработка упала',
        nullable: true,
    })
    error!: string | null;

    @ApiPropertyOptional({ nullable: true })
    receivedAt!: string | null;

    @ApiPropertyOptional({ nullable: true })
    processedAt!: string | null;
}

export class OnecPaymentListDto extends PageResultDto {
    @ApiProperty({ type: [OnecPaymentOperationDto] })
    items!: OnecPaymentOperationDto[];
}
