import { ApiProperty, ApiPropertyOptional, OmitType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayUnique,
    IsArray,
    IsBoolean,
    IsDefined,
    IsEnum,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    Min,
    ValidateNested,
} from 'class-validator';
import { ComplectDto } from '@app/konstructor/document-generate';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { ProductRowSetDto } from '@app/konstructor/document-generate/dto/product-row-set/product-row-set.dto';
import { ContractDto } from '@app/konstructor/dto/contract.dto';
import { SupplyDto } from '@app/konstructor/dto';
import { NextPeriodProperty } from '@app/konstructor/modules/invoice-number-guard/dto/next-period-field';
import {
    SalesDocumentPresentationDto,
    SalesFlowProperty,
    SalesPresentationProperty,
} from '@app/konstructor/modules/sales-document-flow/dto/sales-flow-fields';
import {
    InvoiceDataDto,
    IOfferWordGenerateManagerDto,
    IOfferWordGenerateRecipientDto,
    MANAGER_USER_ID_PROPERTY,
} from '@app/konstructor/offer-word/dto/offer-word-generate-request.dto';
import {
    INVOICE_SET_KIND,
    InvoiceSetKind,
} from '@app/konstructor/modules/konstructor-invoice';

/** Формат файла счёта. */
export const INVOICE_GENERATE_FORMAT = {
    pdf: 'pdf',
    word: 'word',
} as const;

export type InvoiceGenerateFormat =
    (typeof INVOICE_GENERATE_FORMAT)[keyof typeof INVOICE_GENERATE_FORMAT];

/** Сколько общих наборов (по участнику комплекта) принимает ручка. */
export const INVOICE_GENERATE_MAX_GENERAL_SETS = 20;
/** Наборов для сравнения у фронта не больше семи. */
export const INVOICE_GENERATE_MAX_ALTERNATIVE_SETS = 7;
/** Строк наполнения комплекта в снимке журнала. */
export const INVOICE_GENERATE_MAX_COMPLECT = 200;
/** Сколько прежних счетов можно аннулировать за одну выдачу. */
export const INVOICE_GENERATE_MAX_CANCEL = 20;

/**
 * Параметры счёта этой ручки: общий блок счёта КП без признака «счета по
 * презентации» (у ручки «только счёт» презентаций нет).
 */
export class InvoiceGenerateInvoiceDto extends OmitType(InvoiceDataDto, [
    'isByPresentationInvoices',
] as const) {}

/** Наборы строк счёта: общие и для сравнения, с пределами по числу наборов. */
export class InvoiceGenerateSetsDto {
    @ApiProperty({
        description: 'Общие наборы: по одному счёту на набор.',
        type: [ProductRowSetDto],
        maxItems: INVOICE_GENERATE_MAX_GENERAL_SETS,
    })
    @IsArray()
    @ArrayMaxSize(INVOICE_GENERATE_MAX_GENERAL_SETS)
    @ValidateNested({ each: true })
    @Type(() => ProductRowSetDto)
    general: ProductRowSetDto[];

    @ApiProperty({
        description: 'Наборы для сравнения: до семи.',
        type: [ProductRowSetDto],
        maxItems: INVOICE_GENERATE_MAX_ALTERNATIVE_SETS,
    })
    @IsArray()
    @ArrayMaxSize(INVOICE_GENERATE_MAX_ALTERNATIVE_SETS)
    @ValidateNested({ each: true })
    @Type(() => ProductRowSetDto)
    alternative: ProductRowSetDto[];
}

/**
 * Запрос «только счёт»: то же, из чего собирается счёт КП, плюс сделка,
 * формат и действия вокруг выдачи. Вложенные блоки те же классы, что у
 * потоков КП.
 */
export class KonstructorInvoiceGenerateDto {
    @ApiProperty({
        description: 'Домен портала Битрикс.',
        type: String,
        example: 'april-garant.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'Ключ одного нажатия «Выставить»: UUID v4, который генерирует ' +
            'фронт и переиспользует при повторе того же запроса (потеря ' +
            'ответа, повторное нажатие). Повтор с тем же ключом не выдаёт ' +
            'второй счёт: пока первый запрос в работе, ответ 409; когда ' +
            'готов, возвращается тот же ответ (хранится 15 минут). Он же ' +
            'номер события потока продаж.',
        type: String,
        format: 'uuid',
        example: '0b8a5c3e-6f1d-4c7e-9a52-1d2f3a4b5c6d',
    })
    @IsUUID('4')
    operationId: string;

    @ApiProperty({
        description:
            'Сделка, из которой открыт конструктор: в неё уходит счёт.',
        type: Number,
        example: 105819,
    })
    @IsInt()
    @Min(1)
    dealId: number;

    @ApiProperty({
        description: 'Компания сделки (папка на Диске и таймлайн).',
        type: Number,
        example: 4021,
    })
    @IsInt()
    @Min(1)
    companyId: number;

    @ApiProperty({
        description:
            'Id сотрудника Битрикса, который выставляет счёт. Нужен только ' +
            'для сверки с пользователем сессии (чужой id даёт 403). Автор ' +
            'счёта, подпись комментария в сделке и автор аннулирования ' +
            'берутся только из сессии.',
        type: String,
        example: '447',
    })
    @IsString()
    @IsNotEmpty()
    requesterUserId: string;

    @ApiPropertyOptional({
        description:
            'Формат файла: `pdf` (счёт рисуется сразу в PDF, реквизиты ' +
            'поставщика берутся из портала) или `word` (DOCX по шаблону ' +
            'счёта портала). Без поля — `pdf`.',
        enum: Object.values(INVOICE_GENERATE_FORMAT),
        default: INVOICE_GENERATE_FORMAT.pdf,
        example: INVOICE_GENERATE_FORMAT.pdf,
    })
    @IsOptional()
    @IsIn(Object.values(INVOICE_GENERATE_FORMAT))
    format?: InvoiceGenerateFormat;

    @ApiPropertyOptional({
        description:
            'Печать и подписи в PDF-счёте, как `settings.withStamps` у ' +
            'PDF-КП. В Word-счёте печать лежит в шаблоне, поле на него не ' +
            'действует. Без поля печати нет.',
        type: Boolean,
        default: false,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withStamps?: boolean;

    @ApiPropertyOptional({
        description:
            'Вариант комплекта (элемент смарта «Варианты комплекта»), к ' +
            'которому относится счёт. Идёт в журнал счетов, и этому ' +
            'варианту ставится стадия «Счёт» (только вперёд). Элемент ' +
            'должен принадлежать сделке `dealId`: чужой вариант не ' +
            'используется (ни в журнале, ни в стадии), в `warnings` ' +
            'предупреждение.',
        type: Number,
        nullable: true,
        example: 5231,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    variantSmartId?: number | null;

    @ApiProperty({
        description:
            'Поставщик документа (`agents.id`): реквизиты и номер. Должен ' +
            'быть поставщиком портала, иначе 400.',
        type: Number,
        example: 15,
    })
    @IsInt()
    @Min(1)
    providerId: number;

    @ApiProperty({
        description: 'Тип клиента: от него зависит шаблон и подписи счёта.',
        enum: ClientTypeEnum,
    })
    @IsEnum(ClientTypeEnum)
    clientType: ClientTypeEnum;

    @ApiProperty({
        description: 'Поставка счёта: код, подпись и параметры.',
        type: SupplyDto,
    })
    @IsDefined()
    @ValidateNested()
    @Type(() => SupplyDto)
    supply: SupplyDto;

    @ApiProperty({
        description: 'Получатель счёта: клиент, его ИНН и контакт.',
        type: IOfferWordGenerateRecipientDto,
    })
    @IsDefined()
    @ValidateNested()
    @Type(() => IOfferWordGenerateRecipientDto)
    recipient: IOfferWordGenerateRecipientDto;

    @ApiProperty({
        description: 'Вид договора счёта.',
        enum: CONTRACT_LTYPE,
    })
    @IsEnum(CONTRACT_LTYPE)
    contractType: CONTRACT_LTYPE;

    @ApiProperty({
        description: 'Договор: основания и сроки, которые печатает счёт.',
        type: ContractDto,
    })
    @IsDefined()
    @ValidateNested()
    @Type(() => ContractDto)
    contract: ContractDto;

    @ApiProperty({
        description:
            'Наборы строк: `general` (общий) и `alternative` (для ' +
            'сравнения), со строками и итогами. Счёт выставляется по ' +
            'наборам согласно флагам блока `invoice`.',
        type: InvoiceGenerateSetsDto,
    })
    @IsDefined()
    @ValidateNested()
    @Type(() => InvoiceGenerateSetsDto)
    sets: InvoiceGenerateSetsDto;

    @ApiProperty({
        description:
            'Параметры счёта: нужны ли общий счёт и счета по наборам, ' +
            'дата, номер. Номер сверяется с журналом: занятый другим ' +
            'составом заменяется на следующий (в ответе `invoiceNumber`). ' +
            'Пустой номер: при включённом журнале сервер берёт следующий ' +
            'номер у нумератора счетов поставщика (нет нумератора: запасной ' +
            'номер, сверенный с журналом), при выключенном счёт выдаётся ' +
            'без номера.',
        type: InvoiceGenerateInvoiceDto,
    })
    @IsDefined()
    @ValidateNested()
    @Type(() => InvoiceGenerateInvoiceDto)
    invoice: InvoiceGenerateInvoiceDto;

    @ApiProperty({
        description: 'Менеджер: подпись и контакты счёта.',
        type: IOfferWordGenerateManagerDto,
    })
    @IsDefined()
    @ValidateNested()
    @Type(() => IOfferWordGenerateManagerDto)
    manager: IOfferWordGenerateManagerDto;

    @ApiPropertyOptional(MANAGER_USER_ID_PROPERTY)
    // строка цифр тоже число: у `number | null` неявного приведения нет
    @Type(() => Number)
    @IsOptional()
    @IsInt()
    @Min(1)
    managerUserId?: number | null;

    @ApiProperty({
        description: 'Наполнение комплекта (снимок для журнала счетов).',
        type: [ComplectDto],
        maxItems: INVOICE_GENERATE_MAX_COMPLECT,
    })
    @IsArray()
    @ArrayMaxSize(INVOICE_GENERATE_MAX_COMPLECT)
    @ValidateNested({ each: true })
    @Type(() => ComplectDto)
    complect: ComplectDto[];

    @ApiPropertyOptional({
        description:
            'Шаблон счёта портала для формата `word`; чужой или ' +
            'несуществующий: 400. Не задан: шаблон ' +
            'подбирается по порталу, поставщику, типу клиента и поставке. ' +
            'Для `pdf` не нужен.',
        type: String,
        example: '17',
    })
    @IsOptional()
    @IsString()
    invoiceTemplateId?: string;

    @ApiPropertyOptional({
        description:
            'Счета журнала, которые нужно аннулировать после успешной ' +
            'выдачи нового (менеджер отметил «аннулировать прежний ' +
            'неоплаченный счёт»). Только счета этого портала и этой сделки; ' +
            'отказ (оплачен, чужой, не найден) попадает в `warnings` и ' +
            'выдачу нового счёта не отменяет.',
        type: [String],
        maxItems: INVOICE_GENERATE_MAX_CANCEL,
        example: ['2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(INVOICE_GENERATE_MAX_CANCEL)
    @IsUUID('4', { each: true })
    cancelInvoiceIds?: string[];

    @ApiPropertyOptional({
        description:
            'Какие наборы для сравнения выставить: индексы в ' +
            '`sets.alternative` (с нуля). Не задано — все наборы для ' +
            'сравнения (при `invoice.needManyInvoices`). Присылайте все ' +
            'наборы варианта и отмечайте нужные здесь: индекс набора в ' +
            'журнале и номер счёта (N-1, N-2…) остаются исходными.',
        type: [Number],
        maxItems: INVOICE_GENERATE_MAX_ALTERNATIVE_SETS,
        example: [1],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(INVOICE_GENERATE_MAX_ALTERNATIVE_SETS)
    @ArrayUnique()
    @IsInt({ each: true })
    @Min(0, { each: true })
    alternativeIndexes?: number[];

    @SalesFlowProperty()
    salesFlow?: boolean;

    @SalesPresentationProperty()
    presentation?: SalesDocumentPresentationDto;

    @NextPeriodProperty()
    isNextPeriod?: boolean;
}

/** Выданный счёт в ответе. */
export class KonstructorInvoiceGeneratedItemDto {
    @ApiProperty({
        description:
            'Ключ строки журнала, им вызываются действия над счётом. null: ' +
            'журнал счетов на портале выключен или запись не удалась.',
        type: String,
        nullable: true,
        example: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
    })
    id: string | null;

    @ApiProperty({
        description: 'Номер счёта, как напечатан в документе.',
        type: String,
        example: '112-551',
    })
    number: string;

    @ApiProperty({
        description: 'Из какого набора собран счёт.',
        enum: Object.values(INVOICE_SET_KIND),
        example: INVOICE_SET_KIND.general,
    })
    setKind: InvoiceSetKind;

    @ApiProperty({
        description: 'Индекс набора в `sets.general` или `sets.alternative`.',
        type: Number,
        example: 0,
    })
    setIndex: number;

    @ApiProperty({
        description: 'Название документа, как в Битриксе.',
        type: String,
        example: 'Счёт Гарант-Юрист: Интернет, 3 ОД',
    })
    name: string;

    @ApiProperty({
        description: 'Ссылка на файл на нашем сервере.',
        type: String,
        example: 'https://app.example/api/files/abc',
    })
    link: string;

    @ApiProperty({
        description:
            'Ссылка на файл на Диске Битрикса. null: файл на Диск не попал, ' +
            'в сделке остаётся ссылка на наш сервер.',
        type: String,
        nullable: true,
        example: 'https://april-garant.bitrix24.ru/disk/file/1',
    })
    bitrixLink: string | null;

    @ApiProperty({
        description: 'Итог счёта, рубли.',
        type: Number,
        example: 45000,
    })
    sum: number;
}

/** Ответ ручки «только счёт». */
export class KonstructorInvoiceGenerateResponseDto {
    @ApiProperty({
        description:
            'Базовый номер, с которым собраны счета. Отличается от номера ' +
            'запроса, когда сторож номера заменил занятый.',
        type: String,
        nullable: true,
        example: '112-551',
    })
    invoiceNumber: string | null;

    @ApiProperty({
        description:
            'true: все файлы счетов загружены на Диск Битрикса. false: Диск ' +
            'принял не все файлы (в сделке ссылки на наш сервер) либо ' +
            'запись в сделку не удалась совсем (портал недоступен). ' +
            'Счёт при этом выдан: ссылки на файлы есть в `invoices`.',
        type: Boolean,
        example: true,
    })
    savedToDeal: boolean;

    @ApiProperty({
        description:
            'Что менеджеру нужно знать: смена номера, сбой Диска, отказ ' +
            'аннулирования прежнего счёта, счёт без записи в журнал.',
        type: [String],
        example: ['Номер 112-551 уже выдан другому счёту, взят 112-552'],
    })
    warnings: string[];

    @ApiProperty({
        description: 'Выданные счета, по одному на набор.',
        type: [KonstructorInvoiceGeneratedItemDto],
    })
    invoices: KonstructorInvoiceGeneratedItemDto[];

    @ApiProperty({
        description: 'Время выполнения ручки, миллисекунды.',
        type: Number,
        example: 2380,
    })
    durationMs: number;
}
