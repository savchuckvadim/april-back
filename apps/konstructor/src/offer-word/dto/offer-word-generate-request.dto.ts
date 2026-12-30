import {
    ApiProperty,
    ApiPropertyOptional,
    type ApiPropertyOptions,
} from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    ArrayMinSize,
    IsArray,
    IsBoolean,
    IsEnum,
    IsInt,
    IsNumber,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    ProductRowDto,
    ProductRowSetDto,
    ComplectDto,
    COMPARISON_SIDES,
    OfferAlternativeSetComplectsDto,
    OfferComparisonSideDto,
    OfferComplectSectionDto,
    OfferComplectsModeEnum,
} from '@app/konstructor/document-generate';
import { ClientTypeEnum } from '../../document-generate/type/client.type';
import { ContractDto } from '../../dto/contract.dto';
import { CONTRACT_LTYPE } from '../../document-generate/type/contract.type';
import { SupplyDto } from '../../dto';

export class InvoiceDataDto {
    @ApiProperty({ description: 'Need general invoice' })
    @IsBoolean()
    needGeneralInvoice: boolean;
    @ApiProperty({ description: 'Need many invoices' })
    @IsBoolean()
    needManyInvoices: boolean;
    @ApiProperty({ description: 'Is by presentation invoices' })
    @IsBoolean()
    isByPresentationInvoices: boolean;
    @ApiProperty({ description: 'Invoice date' })
    @IsString()
    @IsOptional()
    invoiceDate: string;
    @ApiProperty({ description: 'Invoice number' })
    @IsString()
    @IsOptional()
    invoiceNumber?: string;
}
export class IOfferWordGenerateRecipientDto {
    @ApiProperty({ description: 'Name of the recipient' })
    @IsString()
    @IsOptional()
    name?: string;
    @ApiProperty({ description: 'INN of the recipient' })
    @IsString()
    @IsOptional()
    inn?: string;
    @ApiProperty({ description: 'Company name of the recipient' })
    @IsString()
    @IsOptional()
    companyName?: string;
    @ApiProperty({ description: 'Position of the recipient' })
    @IsString()
    @IsOptional()
    position?: string;
    @ApiProperty({ description: 'Position case of the recipient' })
    @IsString()
    @IsOptional()
    positionCase?: string;

    @ApiProperty({ description: 'Name case of the recipient' })
    @IsString()
    @IsOptional()
    nameCase?: string;
}
/**
 * Swagger поля `managerUserId`: одно описание у запросов КП (Word и PDF) и
 * у ручки «только счёт».
 */
export const MANAGER_USER_ID_PROPERTY: ApiPropertyOptions = {
    description:
        'Id сотрудника Битрикса, чьё имя стоит в подписи счёта (блок ' +
        '`manager`): ответственный сделки, без сделки — тот, кто открыл ' +
        'конструктор. Журнал счетов пишет его менеджером счёта, по нему 1С ' +
        'сопоставляет менеджера. Целое больше нуля, строка цифр тоже ' +
        'принимается. Без поля менеджером счёта считается тот, кто его ' +
        'выставил, как раньше.',
    type: Number,
    nullable: true,
    example: 447,
};

export class IOfferWordGenerateManagerDto {
    @ApiProperty({ description: 'Name of the manager' })
    @IsString()
    @IsOptional()
    name?: string;
    @ApiProperty({ description: 'Email of the manager' })
    @IsString()
    @IsOptional()
    email?: string;
    @ApiProperty({ description: 'Phone of the manager' })
    @IsString()
    @IsOptional()
    phone?: string;
    @ApiProperty({ description: 'Position of the manager' })
    @IsString()
    @IsOptional()
    position?: string;
}

export class ProductRowFullSetsDto {
    @ApiProperty({
        description: 'General set of the product rows',
        type: [ProductRowSetDto],
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ProductRowSetDto)
    general: ProductRowSetDto[];
    @ApiProperty({
        description: 'Alternative set of the product rows',
        type: [ProductRowSetDto],
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ProductRowSetDto)
    alternative: ProductRowSetDto[];
}
export class OfferWordByTemplateGenerateDto {
    @ApiProperty({ description: 'ID of the template' })
    @IsString()
    templateId: string;

    @ApiProperty({ description: 'ID of the invoice template' })
    @IsString()
    invoiceTemplateId: string;

    @ApiProperty({ description: 'Domain of the company' })
    @IsString()
    domain: string;

    @ApiProperty({ description: 'ID of the company' })
    @IsString()
    companyId: string;

    @ApiProperty({ description: 'ID of the deal' })
    @IsString()
    dealId: string;

    @ApiProperty({ description: 'ID of the provider' })
    @IsNumber()
    providerId: number;

    @ApiProperty({ description: 'ID of the user' })
    @IsNumber()
    userId: number;

    @ApiProperty({
        description: 'Type of the contract',
        enum: CONTRACT_LTYPE,
    })
    @IsEnum(CONTRACT_LTYPE)
    contractType: CONTRACT_LTYPE;

    @ApiProperty({
        description: 'Complect of the contract',
        type: [ComplectDto],
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ComplectDto)
    complect: ComplectDto[];

    @ApiPropertyOptional({
        type: [OfferComplectSectionDto],
        description:
            'Комплекты общего набора со своим наполнением: название, подпись поставки и группы инфоблоков каждого комплекта. По ним КП печатает наполнение по комплектам (complectsMode: separate); Word-шаблон получает их в данных ComplectSections. Без поля КП печатается как раньше: одно объединённое наполнение из `complect`',
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => OfferComplectSectionDto)
    complects?: OfferComplectSectionDto[];

    @ApiPropertyOptional({
        enum: OfferComplectsModeEnum,
        enumName: 'OfferComplectsMode',
        default: OfferComplectsModeEnum.MERGED,
        description:
            'Как печатать наполнение общего набора: merged — объединённое наполнение одним списком без повторов (поле `complect`); separate — по комплектам, у каждого свой раздел со своим заголовком (поле `complects`, нужно два комплекта и больше). Без поля действует merged. Настройка одинакова для Word и PDF',
    })
    @IsOptional()
    @IsEnum(OfferComplectsModeEnum)
    complectsMode?: OfferComplectsModeEnum;

    @ApiPropertyOptional({
        type: [OfferAlternativeSetComplectsDto],
        description:
            'Наполнение наборов для сравнения: по разделу на набор — номер и заголовок набора из таблицы цен и наполнение его комплектов. Поле есть и не пусто — после наполнения общего набора КП печатает блок «Наполнение наборов для сравнения»; Word-шаблон получает его в данных AlternativeComplectSections и флаге IsAlternativeComplects. Без поля или с пустым списком КП печатается как раньше. Настройка одинакова для Word и PDF',
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => OfferAlternativeSetComplectsDto)
    alternativeComplects?: OfferAlternativeSetComplectsDto[];

    @ApiPropertyOptional({
        type: [OfferComparisonSideDto],
        minItems: COMPARISON_SIDES,
        maxItems: COMPARISON_SIDES,
        description:
            'Таблица сравнения двух наполнений: ровно две стороны, левая и правая. Блоки стоят друг напротив друга по разделам, ячейка стороны, где блока нет, закрашена серым. Печатается перед описанием наполнения. Блоки сопоставляются по коду, поэтому пакет энциклопедий клиент присылает раскрытым в отдельные энциклопедии: иначе пакет и входящая в него энциклопедия разойдутся по разным строкам. Word-шаблон получает таблицу в данных ComplectsComparison. Без поля КП печатается как раньше',
    })
    @IsOptional()
    @IsArray()
    @ArrayMinSize(COMPARISON_SIDES)
    @ArrayMaxSize(COMPARISON_SIDES)
    @ValidateNested({ each: true })
    @Type(() => OfferComparisonSideDto)
    complectsComparison?: OfferComparisonSideDto[];

    @ApiProperty({ description: 'Supply of the contract', type: SupplyDto })
    @ValidateNested()
    @Type(() => SupplyDto)
    supply: SupplyDto;

    @ApiProperty({ description: 'Contract of the contract', type: ContractDto })
    @ValidateNested()
    @Type(() => ContractDto)
    contract: ContractDto;

    @ApiProperty({ description: 'Rows of the contract', type: [ProductRowDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ProductRowDto)
    rows: ProductRowDto[];

    @ApiProperty({
        description: 'Product set of the contract',
        type: ProductRowFullSetsDto,
    })
    @ValidateNested()
    @Type(() => ProductRowFullSetsDto)
    sets: ProductRowFullSetsDto;

    @ApiProperty({ description: 'Total of the contract', type: ProductRowDto })
    @ValidateNested()
    @Type(() => ProductRowDto)
    total: ProductRowDto;

    @ApiProperty({
        description: 'Client type of the contract',
        enum: ClientTypeEnum,
    })
    @IsEnum(ClientTypeEnum)
    clientType: ClientTypeEnum;

    @ApiProperty({
        required: false,
        default: false,
        description:
            'true — документы отдаются в DOCX; false или не передавать — DOCX конвертируется в PDF (при сбое конвертации остаётся DOCX)',
    })
    @IsOptional()
    @IsBoolean()
    isWord?: boolean;

    @ApiProperty({
        description: 'Recipient of the contract',
        type: IOfferWordGenerateRecipientDto,
    })
    @ValidateNested()
    @Type(() => IOfferWordGenerateRecipientDto)
    recipient: IOfferWordGenerateRecipientDto;

    @ApiProperty({
        description: 'Manager of the contract',
        type: IOfferWordGenerateManagerDto,
    })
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

    @ApiProperty({ description: 'Invoice data', type: InvoiceDataDto })
    @ValidateNested()
    @Type(() => InvoiceDataDto)
    invoice: InvoiceDataDto;

    @ApiProperty({ description: 'Without queue' })
    @IsBoolean()
    @IsOptional()
    withoutQueue?: boolean;

    @ApiProperty({
        required: false,
        default: false,
        description:
            'true — сохранять документы только в Bitrix Disk; false или не передавать — сохранять и на сервере, и в Bitrix',
    })
    @IsOptional()
    @IsBoolean()
    onlyBitrixSave?: boolean;

    @ApiPropertyOptional({
        description:
            'КП с сопроводительным письмом. Без поля и при true письмо печатается, как раньше. false отдаёт Word-шаблону метку WithLetter = false: письмо и подпись с печатью исчезают у шаблонов, где они обёрнуты условным блоком {#WithLetter}…{/WithLetter}. Текст письма и картинки подписи лежат в самом файле шаблона, поэтому шаблон без такого блока печатает их при любом значении. У PDF-КП флаг лежит в settings.withLetter.',
        type: Boolean,
        default: true,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    withLetter?: boolean;
}
