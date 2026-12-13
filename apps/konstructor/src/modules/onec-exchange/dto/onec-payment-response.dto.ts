import { PageResultDto } from '@lib/shared';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    INVOICE_STATUS,
    InvoiceStatus,
} from '@app/konstructor/modules/konstructor-invoice';
import {
    ONEC_MATCH_TYPE,
    ONEC_PAYMENT_STATE,
    ONEC_PAYMENT_STATUS,
    OnecMatchType,
    OnecPaymentState,
    OnecPaymentStatus,
} from '../type/onec-payment.type';

/** Счёт, на который операция положила деньги. */
export class OnecMatchedInvoiceDto {
    @ApiProperty({
        description:
            'Ключ версии счёта в журнале (invoice.id). По нему 1С берёт состав: GET /api/onec/invoices/{id}. Искать счёт по номеру не нужно: под одним номером бывает несколько версий.',
        example: 'ce528d0f-a76a-423e-adf6-81d87f30f62b',
    })
    id!: string;

    @ApiProperty({ description: 'Номер счёта', example: '112-6813' })
    number!: string;

    @ApiProperty({
        description:
            'Версия счёта под этим номером, с 1: менеджер мог пересобрать набор под тем же номером.',
        example: 2,
    })
    version!: number;

    @ApiProperty({ description: 'Сделка Битрикса', example: 37898 })
    dealId!: number;

    @ApiProperty({ description: 'Сумма счёта', example: 50432 })
    sum!: number;
}

/** Доля операции на счёте. */
export class OnecPaymentAllocationDto extends OnecMatchedInvoiceDto {
    @ApiProperty({
        description:
            'Сколько этой операции положено на счёт. Сумма по счёту всего — paidSum в детализации счёта.',
        example: 50432,
    })
    allocated!: number;

    @ApiProperty({
        description:
            'Статус счёта после всех оплат: issued — не оплачен, partial — оплачен частично, paid — оплачен, cancelled — отменён.',
        enum: Object.values(INVOICE_STATUS),
        example: 'paid',
    })
    invoiceStatus!: InvoiceStatus;
}

/** Операция оплаты: что 1С видит сразу после отправки и при опросе. */
export class OnecPaymentOperationDto {
    @ApiProperty({
        description:
            'Номер операции: по нему 1С опрашивает результат (GET /api/onec/payments/{operationId}). Повтор того же платежа отдаёт ту же операцию.',
        example: 'b6e0b8f2-3f0a-4c8e-9a51-7d1f0c9e2a11',
    })
    operationId!: string;

    @ApiProperty({
        description: 'GUID документа поступления в 1С',
        example: '5f1c2a40-7c9e-11ef-9b6a-00155d0a1f01',
    })
    paymentId!: string;

    @ApiProperty({
        description: 'Что прислала 1С: paid — проведено, cancelled — отменено.',
        enum: Object.values(ONEC_PAYMENT_STATUS),
        example: 'paid',
    })
    status!: OnecPaymentStatus;

    @ApiProperty({
        description:
            'queued — ждёт обработки (опросить позже); matched — платёж разложен по счетам (для отмены — доли сняты); unmatched — счёт не найден или версию нельзя выбрать однозначно, менеджер получил сообщение, привязка вручную в админке; resolved — привязан вручную; failed — обработка упала, причина в error (повторите ту же отправку).',
        enum: Object.values(ONEC_PAYMENT_STATE),
        example: 'matched',
    })
    state!: OnecPaymentState;

    @ApiPropertyOptional({
        description:
            'Как найден счёт: number — по номеру (расшифровка или назначение), inn_sum — по ИНН и сумме, manual — вручную в админке.',
        enum: Object.values(ONEC_MATCH_TYPE),
        nullable: true,
        example: 'number',
    })
    matchType!: OnecMatchType | null;

    @ApiPropertyOptional({
        description:
            'Первый счёт операции (для совместимости). Все счета с суммами — в allocations.',
        type: OnecMatchedInvoiceDto,
        nullable: true,
    })
    invoice!: OnecMatchedInvoiceDto | null;

    @ApiProperty({
        description:
            'На какие счета и сколько положила операция (активные доли). Пусто у спорной оплаты, у отмены и после ручной отвязки.',
        type: [OnecPaymentAllocationDto],
    })
    allocations!: OnecPaymentAllocationDto[];

    @ApiPropertyOptional({
        type: String,
        description: 'Почему обработка упала (state = failed)',
        nullable: true,
    })
    error!: string | null;

    @ApiPropertyOptional({
        type: String,
        description:
            'Когда операция принята (ISO 8601). При перепроведении — время последнего приёма.',
        nullable: true,
        example: '2026-12-13T09:15:02.000Z',
    })
    receivedAt!: string | null;

    @ApiPropertyOptional({
        type: String,
        description: 'Когда операция обработана (ISO 8601)',
        nullable: true,
        example: '2026-12-13T09:15:04.000Z',
    })
    processedAt!: string | null;
}

export class OnecPaymentListDto extends PageResultDto {
    @ApiProperty({
        description: 'Операции портала, свежие первыми',
        type: [OnecPaymentOperationDto],
    })
    items!: OnecPaymentOperationDto[];
}
