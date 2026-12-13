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

/** Фильтр списка выданных счетов. */
export class OnecInvoiceListQueryDto extends PageQueryDto {
    @ApiPropertyOptional({
        description: 'Счета, выданные начиная с этой даты (ISO 8601).',
        example: '2026-12-01',
    })
    @IsOptional()
    @IsISO8601()
    from?: string;

    @ApiPropertyOptional({
        description: 'Сделка Битрикса',
        example: 37898,
    })
    @IsOptional()
    @Type(() => Number)
    @IsInt()
    @Min(1)
    dealId?: number;

    @ApiPropertyOptional({
        description: 'ИНН клиента',
        example: '7708450296',
    })
    @IsOptional()
    @IsString()
    inn?: string;

    @ApiPropertyOptional({
        description: 'Тип клиента: fiz, ip, org, org_state, advokat',
        example: 'org_state',
    })
    @IsOptional()
    @IsString()
    clientType?: string;

    @ApiPropertyOptional({
        description:
            'Номер счёта целиком. Вернёт все версии номера: менеджер мог пересобрать набор под тем же номером.',
        example: '112-6813',
    })
    @IsOptional()
    @IsString()
    number?: string;

    @ApiPropertyOptional({
        description:
            'issued — не оплачен, partial — оплачен частично, paid — оплачен, cancelled — отменён.',
        enum: Object.values(INVOICE_STATUS),
        example: 'paid',
    })
    @IsOptional()
    @IsIn(Object.values(INVOICE_STATUS))
    status?: InvoiceStatus;
}

/** Строка счёта: товар набора, как он ушёл в документ. */
export class OnecInvoiceRowDto {
    @ApiProperty({ description: 'Название товара', example: 'Гарант-Офис' })
    name!: string;

    @ApiProperty({ description: 'Количество (месяцев)', example: 4 })
    quantity!: number;

    @ApiProperty({ description: 'Сумма строки', example: 50432 })
    sum!: number;
}

/** Версия выданного счёта из журнала. */
export class OnecInvoiceDto {
    @ApiProperty({
        description:
            'Ключ версии счёта (invoice.id). Неизменен: оплата и детализация ссылаются на него.',
        example: 'ce528d0f-a76a-423e-adf6-81d87f30f62b',
    })
    id!: string;

    @ApiProperty({ description: 'Номер счёта', example: '112-6813' })
    number!: string;

    @ApiProperty({
        description:
            'Версия под этим номером, с 1. Новая версия появляется, когда номер выдан ещё раз с другим составом (с 14.12 сервер в таком случае выдаёт новый номер, версии остаются для прежних счетов и ручных номеров).',
        example: 1,
    })
    version!: number;

    @ApiProperty({
        description:
            'У номера есть версия новее. Заменённую версию тоже могут оплатить: клиент платит по тому PDF, что получил.',
        example: false,
    })
    superseded!: boolean;

    @ApiProperty({
        description: 'Дата выдачи, yyyy-MM-dd',
        example: '2026-12-13',
    })
    issuedAt!: string;

    @ApiProperty({ description: 'Сделка Битрикса', example: 37898 })
    dealId!: number;

    @ApiPropertyOptional({
        type: Number,
        nullable: true,
        description:
            'Вариант комплекта (смарт «Варианты»), если счёт выставлен по одному варианту',
        example: 18,
    })
    variantSmartId!: number | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Наша организация-поставщик',
        example: 'ООО фирма «Апрель»',
    })
    providerName!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'ИНН нашей организации',
        example: '2629006843',
    })
    providerInn!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'ИНН клиента; бывает пустым, счёт разрешён без ИНН',
        example: '7708450296',
    })
    clientInn!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Клиент',
        example: 'ООО «Ромашка»',
    })
    clientName!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Тип клиента: fiz, ip, org, org_state, advokat',
        example: 'org',
    })
    clientType!: string | null;

    @ApiProperty({ description: 'Сумма счёта', example: 50432 })
    sum!: number;

    @ApiProperty({
        description: 'general — общий набор, alternative — набор для сравнения',
        enum: Object.values(INVOICE_SET_KIND),
        example: 'general',
    })
    setKind!: InvoiceSetKind;

    @ApiPropertyOptional({
        type: Number,
        nullable: true,
        description: 'Индекс набора в запросе (0 — первый)',
        example: 0,
    })
    setIndex!: number | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Комплект, как назван в счёте',
        example: 'Гарант-Офис',
    })
    complectTitle!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Вид договора',
        example: 'service',
    })
    contractType!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Вид поставки',
        example: 'Интернет 2 ОД',
    })
    supplyTitle!: string | null;

    @ApiProperty({ description: 'Строки счёта', type: [OnecInvoiceRowDto] })
    rows!: OnecInvoiceRowDto[];

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Файл счёта на Диске Битрикса',
    })
    fileUrl!: string | null;

    @ApiProperty({
        description:
            'issued — не оплачен, partial — оплачен частично, paid — оплачен (с допуском в копейку), cancelled — отменён.',
        enum: Object.values(INVOICE_STATUS),
        example: 'paid',
    })
    status!: InvoiceStatus;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Дата последней оплаты, yyyy-MM-dd',
        example: '2026-12-13',
    })
    paidAt!: string | null;

    @ApiPropertyOptional({
        type: Number,
        nullable: true,
        description: 'Сколько оплачено всего (сумма активных долей платежей)',
        example: 50432,
    })
    paidSum!: number | null;
}

export class OnecInvoiceListDto extends PageResultDto {
    @ApiProperty({
        description: 'Версии счетов, свежие первыми',
        type: [OnecInvoiceDto],
    })
    items!: OnecInvoiceDto[];
}

/** Элемент справочника 1С, сопоставленный нашему коду. */
export class OnecItemRefDto {
    @ApiProperty({ description: 'Справочник 1С', example: 'Комплекты' })
    catalog!: string;

    @ApiProperty({
        description:
            'Ключ элемента: guid, у перечислений («ВидДоговора») — имя',
        example: '9cc435ba-0b41-11e9-9883-28c63f46030b',
    })
    itemKey!: string;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'GUID элемента в 1С (у перечислений нет)',
        example: '9cc435ba-0b41-11e9-9883-28c63f46030b',
    })
    guid!: string | null;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Код в 1С',
        example: '1',
    })
    code!: string | null;

    @ApiProperty({
        description: 'Наименование в 1С',
        example: 'ГАРАНТ-Бухгалтер',
    })
    name!: string;

    @ApiProperty({
        description:
            'Элемента нет в последней выгрузке справочников: соответствие стоит проверить',
        example: false,
    })
    removed!: boolean;
}

/** Блок наполнения и его элемент в справочнике блоков 1С. */
export class OnecInvoiceBlockDto {
    @ApiProperty({ description: 'Наш код блока', example: 'rus' })
    code!: string;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Наше название',
        example: 'Законодательство России',
    })
    name!: string | null;

    @ApiPropertyOptional({
        nullable: true,
        description: 'Элемент БлокиБол / Блоки_мал / Блоки_друг / Блоки_проф',
        type: OnecItemRefDto,
    })
    ref!: OnecItemRefDto | null;
}

/** Счёт на языке 1С: GUID элементов справочников по соответствиям. */
export class OnecInvoiceMappingDto {
    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'Организации',
    })
    organization!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'Комплекты',
    })
    complect!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'носитель',
    })
    carrier!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'размещение',
    })
    placement!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'доставка',
    })
    delivery!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'периодичность',
    })
    periodicity!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'ВидДоговора (по виду поставки и бюджетности клиента)',
    })
    contractKind!: OnecItemRefDto | null;

    @ApiPropertyOptional({
        nullable: true,
        type: OnecItemRefDto,
        description: 'Менеджер (кто выдал счёт)',
    })
    manager!: OnecItemRefDto | null;

    @ApiProperty({
        description: 'Выбранные блоки наполнения',
        type: [OnecInvoiceBlockDto],
    })
    blocks!: OnecInvoiceBlockDto[];

    @ApiProperty({
        description:
            'Что не сопоставлено, словами. Пока список не пуст, документ в 1С из этого счёта собрать нельзя: соответствия заполняются в админке.',
        type: [String],
        example: ['поставка internet_std: доставка'],
    })
    unmapped!: string[];
}

/** Доля платежа на счёте. */
export class OnecInvoiceAllocationDto {
    @ApiProperty({
        description: 'Операция оплаты',
        example: 'b6e0b8f2-3f0a-4c8e-9a51-7d1f0c9e2a11',
    })
    operationId!: string;

    @ApiProperty({
        description: 'GUID поступления в 1С',
        example: '5f1c2a40-7c9e-11ef-9b6a-00155d0a1f01',
    })
    paymentId!: string;

    @ApiProperty({ description: 'Сумма доли', example: 25000 })
    sum!: number;

    @ApiPropertyOptional({
        type: String,
        nullable: true,
        description: 'Дата поступления, yyyy-MM-dd',
        example: '2026-12-13',
    })
    paymentDate!: string | null;

    @ApiProperty({
        description:
            'Доля действует. Снятые: отмена, перепроведение, ручная отвязка.',
        example: true,
    })
    active!: boolean;
}

/** Детализация версии счёта для 1С. */
export class OnecInvoiceDetailDto extends OnecInvoiceDto {
    @ApiPropertyOptional({
        nullable: true,
        description:
            'Замороженный состав (версия 1): набор с ценами, мерой, скидкой и комплектом, получатель, менеджер, поставка, договор, срок оплаты, наполнение. У счетов до 14.12 нет.',
        type: Object,
    })
    snapshot!: Record<string, unknown> | null;

    @ApiProperty({
        description: 'Доли платежей по счёту, свежие первыми',
        type: [OnecInvoiceAllocationDto],
    })
    allocations!: OnecInvoiceAllocationDto[];

    @ApiProperty({
        description: 'GUID 1С по соответствиям справочников',
        type: OnecInvoiceMappingDto,
    })
    onec!: OnecInvoiceMappingDto;
}
