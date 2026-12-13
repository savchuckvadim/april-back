import { PageResultDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMinSize,
    IsArray,
    IsInt,
    IsNumber,
    IsOptional,
    IsUUID,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    INVOICE_STATUS,
    InvoiceStatus,
} from '@app/konstructor/modules/konstructor-invoice';
import { OnecPaymentOperationDto } from '@app/konstructor/modules/onec-exchange';
import { OnecPaymentListQueryDto } from '@app/konstructor/modules/onec-exchange/dto/onec-payment-request.dto';

/** Фильтры списка оплат 1С портала. */
export class AdminOnecPaymentsQueryDto extends OnecPaymentListQueryDto {
    @ApiProperty({ description: 'Портал, чьи оплаты нужны', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;
}

/** Портал запроса: проверка, что операция принадлежит ему. */
export class AdminOnecPortalDto {
    @ApiProperty({ description: 'Портал операции', example: 1 })
    @Type(() => Number)
    @IsInt()
    @Min(1)
    portalId!: number;
}

/** Ссылка платежа на счёт: что 1С написала в расшифровке или назначении. */
export class AdminOnecPaymentRefDto {
    @ApiProperty({ description: 'Номер счёта', example: '112-6813' })
    number!: string;

    @ApiPropertyOptional({
        type: Number,
        nullable: true,
        description:
            'Сумма на этот счёт; null — номер из назначения, суммы нет',
        example: 50432,
    })
    sum!: number | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Дата счёта в 1С',
        example: '2026-12-13',
    })
    date!: string | null;

    @ApiProperty({
        description: 'invoices — расшифровка 1С, purpose — назначение платежа',
        enum: ['invoices', 'purpose'],
        example: 'invoices',
    })
    source!: 'invoices' | 'purpose';
}

/** Версия счёта, к которой можно привязать оплату. */
export class AdminInvoiceCandidateDto {
    @ApiProperty({
        description: 'Ключ версии счёта',
        example: 'ce528d0f-a76a-423e-adf6-81d87f30f62b',
    })
    id!: string;

    @ApiProperty({ description: 'Номер', example: '112-6813' })
    number!: string;

    @ApiProperty({ description: 'Версия под номером', example: 1 })
    version!: number;

    @ApiProperty({
        description: 'Заменена более новой версией',
        example: false,
    })
    superseded!: boolean;

    @ApiProperty({ description: 'Сделка', example: 37898 })
    dealId!: number;

    @ApiProperty({ description: 'Сумма счёта', example: 50432 })
    sum!: number;

    @ApiPropertyOptional({
        type: Number,
        nullable: true,
        description: 'Оплачено всего',
        example: 0,
    })
    paidSum!: number | null;

    @ApiProperty({
        description: 'Статус',
        enum: Object.values(INVOICE_STATUS),
        example: 'issued',
    })
    status!: InvoiceStatus;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Комплект',
        example: 'Гарант-Офис',
    })
    complectTitle!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Поставка',
        example: 'Интернет 2 ОД',
    })
    supplyTitle!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'ИНН клиента',
        example: '7708450296',
    })
    clientInn!: string | null;

    @ApiProperty({ description: 'Дата выдачи', example: '2026-12-13' })
    issuedAt!: string;
}

/** Операция оплаты для админки: ответ 1С, тело платежа и кандидаты. */
export class AdminOnecPaymentDto extends OnecPaymentOperationDto {
    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Номер поступления в 1С',
        example: '245',
    })
    number!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Дата поступления',
        example: '2026-12-13',
    })
    paymentDate!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'ИНН плательщика',
        example: '7708450296',
    })
    inn!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'ИНН нашей организации',
        example: '2629006843',
    })
    orgInn!: string | null;

    @ApiProperty({ description: 'Сумма поступления', example: 50432 })
    sum!: number;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Назначение платежа',
    })
    purpose!: string | null;

    @ApiProperty({
        description: 'Ссылки платежа на счета',
        type: [AdminOnecPaymentRefDto],
    })
    refs!: AdminOnecPaymentRefDto[];

    @ApiProperty({
        description:
            'Версии счетов, к которым можно привязать оплату: все версии номеров из ссылок, без номеров — открытые счета клиента по ИНН.',
        type: [AdminInvoiceCandidateDto],
    })
    candidates!: AdminInvoiceCandidateDto[];
}

export class AdminOnecPaymentListDto extends PageResultDto {
    @ApiProperty({
        description: 'Операции, свежие первыми',
        type: [AdminOnecPaymentDto],
    })
    items!: AdminOnecPaymentDto[];
}

/** Доля ручной привязки. */
export class AdminOnecAllocationInputDto {
    @ApiProperty({
        description: 'Версия счёта (invoice.id)',
        example: 'ce528d0f-a76a-423e-adf6-81d87f30f62b',
    })
    @IsUUID()
    invoiceId!: string;

    @ApiPropertyOptional({
        description:
            'Сумма на этот счёт. У единственного счёта можно не указывать — вся сумма платежа.',
        example: 50432,
    })
    @IsOptional()
    @IsNumber()
    sum?: number;
}

/** Привязать оплату к версиям счетов вручную. */
export class AdminOnecResolveDto extends AdminOnecPortalDto {
    @ApiProperty({
        description: 'Счета и суммы',
        type: [AdminOnecAllocationInputDto],
    })
    @IsArray()
    @ArrayMinSize(1)
    @ValidateNested({ each: true })
    @Type(() => AdminOnecAllocationInputDto)
    allocations!: AdminOnecAllocationInputDto[];
}

/** Итог временной ручки backfill. */
export class AdminOnecBackfillResultDto {
    @ApiProperty({
        description: 'Строкам журнала посчитан отпечаток состава',
        example: 4,
    })
    fingerprints!: number;

    @ApiProperty({
        description: 'Найденные раньше оплаты получили долю на счёт',
        example: 2,
    })
    allocated!: number;

    @ApiProperty({
        description: 'Пропущено: уже разложены, отменены позже или счёта нет',
        example: 1,
    })
    skipped!: number;
}
