import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsDefined,
    IsEnum,
    IsNumber,
    IsObject,
    IsOptional,
    IsString,
    ValidateNested,
} from 'class-validator';
import { IsObjectArray } from '@lib/core/decorators/dto/object-array.decorator';
import {
    ProductRowDto,
    ProductRowSetDto,
    PriceDto,
    RegionDto,
    RegionsDto,
    ComplectDto,
} from '@app/konstructor/document-generate';
//
import { ClientTypeEnum } from '../../document-generate/type/client.type';
import { BxRqDto } from '../../document-generate/dto/bx-rq/bx-rq.dto';
import { ContractSpecificationDto } from '../../document-generate/dto/specification/specification.dto';
import { DocumentVariantDto } from '../../document-generate/dto/document-variant/document-variant.dto';
import { CONTRACT_LTYPE } from '../../document-generate/type/contract.type';
import {
    ApiProperty,
    ApiPropertyOptional,
    ApiExtraModels,
} from '@nestjs/swagger';
import { ContractDto } from '../../dto/contract.dto';
import { SupplyReportFormat } from '../lib/supply-report-format';
import {
    ConsaltingPayload,
    ContractProviderStatePayload,
    SupplyReportContactPayload,
    SupplyReportFormPayloadItem,
} from '../lib/supply-report-payload.type';

class PlacementDto {
    @ApiProperty({ description: 'Placement of the contract' })
    @IsString()
    placement: string;
    @ApiProperty({ description: 'Options of the placement', type: Object })
    @IsObject()
    options: { ID: number };
}

/**
 * Поставка отчёта о поставке. Отчёт читает из неё только `type` — выбор
 * шаблона (generate.use-case) и данные отчёта (supply-report-data.service),
 * поэтому остальные поля необязательны.
 *
 * Отдельный класс, а не `ProductRowSupplyDto`: тот описывает поставку СТРОКИ
 * КП, счёта и договора, где `forkp` (подпись поставки для КП) обязателен, и
 * его трогать нельзя. Легаси-фронт кладёт сюда объект текущей поставки
 * (`state.od.currentOd`): подпись КП в нём называется `quantityForKp`, а
 * `forkp` нет — с `ProductRowSupplyDto` отчёт отвечал 400
 * «supply.forkp must be a string» (gsr, 16.11.2026). Лишние поля легаси
 * (`contractName`, `coefficient`…) whitelist срезает — отчёт их не читает.
 */
export class SupplyReportSupplyDto {
    @ApiProperty({ description: 'internet | proxima', type: String })
    @IsString()
    type: 'internet' | 'proxima';

    @ApiPropertyOptional({ type: String })
    @IsOptional()
    @IsString()
    name?: string;

    @ApiPropertyOptional({
        description: 'Подпись поставки для КП; отчётом не читается',
        type: String,
    })
    @IsOptional()
    @IsString()
    forkp?: string;

    @ApiPropertyOptional({ description: 'Легаси-номер поставки', type: Number })
    @IsOptional()
    @IsNumber()
    number?: number;
}

/** Тип клиента в виде, в котором его шлёт легаси-конструктор (SelectItem). */
export class ClientTypeSelectDto {
    @ApiPropertyOptional({ type: Number, example: 0 })
    @IsOptional()
    @IsNumber()
    id?: number;

    @ApiProperty({
        type: String,
        enum: ClientTypeEnum,
        example: ClientTypeEnum.ORG,
        description: 'Код типа клиента — по нему и работает генерация.',
    })
    @IsString()
    code: string;

    @ApiPropertyOptional({ type: String, example: 'Организация Коммерческая' })
    @IsOptional()
    @IsString()
    name?: string;

    @ApiPropertyOptional({ type: String, example: 'Организация Коммерческая' })
    @IsOptional()
    @IsString()
    title?: string;
}

// oneOf в clientType ссылается на схему по $ref — без регистрации orval её не видит
@ApiExtraModels(ClientTypeSelectDto)
export class DocumentSupplyReportGenerateDto {
    @ApiProperty({ description: 'Domain of the company' })
    @IsString()
    domain: string;

    @ApiProperty({ description: 'ID of the company' })
    @IsString()
    companyId: string;

    @ApiProperty({
        description: 'Placement of the contract',
        type: PlacementDto,
        required: false,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => PlacementDto)
    placement?: PlacementDto;

    @ApiProperty({ description: 'Is the contract a product', required: false })
    @IsOptional()
    @IsBoolean()
    isProd?: boolean;

    @ApiProperty({ description: 'ID of the deal' })
    @IsString()
    dealId: string;

    @ApiProperty({ description: 'ID of the provider' })
    @IsNumber()
    providerId: number;

    @ApiProperty({ description: 'ID of the user' })
    @IsNumber()
    userId: number;

    @ApiPropertyOptional({
        description:
            'Формат отчёта. docx (по умолчанию): Word по шаблону и PDF-копия через LibreOffice. pdf: отчёт рисуется сразу в PDF из данных отчёта, шаблон Word не нужен; ссылки link, document и file ведут на PDF.',
        enum: SupplyReportFormat,
        enumName: 'SupplyReportFormat',
        default: SupplyReportFormat.DOCX,
        example: SupplyReportFormat.PDF,
    })
    @IsOptional()
    @IsEnum(SupplyReportFormat)
    format?: SupplyReportFormat;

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

    @ApiProperty({
        description:
            'Поставка отчёта. Читается только type (шаблон и данные отчёта).',
        type: SupplyReportSupplyDto,
    })
    @ValidateNested()
    @Type(() => SupplyReportSupplyDto)
    supply: SupplyReportSupplyDto;

    @ApiPropertyOptional({
        description:
            'Цены оффера. Легаси-конструктор это поле не шлёт, поэтому обязательным его делать нельзя — иначе весь запрос отвалится с 400 ещё до сервиса.',
        type: PriceDto,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => PriceDto)
    price?: PriceDto;

    @ApiProperty({ description: 'Contract of the contract', type: ContractDto })
    @ValidateNested()
    @Type(() => ContractDto)
    contract: ContractDto;

    @ApiProperty({ description: 'Regions of the contract', type: RegionsDto })
    @ValidateNested()
    @Type(() => RegionsDto)
    regions: RegionsDto;

    @ApiProperty({ description: 'Region of the contract', type: RegionDto })
    @ValidateNested()
    @Type(() => RegionDto)
    region: RegionDto;

    @ApiProperty({
        description: 'Rows of the contract (легаси; отчёт читает arows)',
        type: [ProductRowDto],
        required: false,
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ProductRowDto)
    rows?: ProductRowDto[];

    @ApiProperty({ description: 'Total of the contract', type: ProductRowDto })
    @ValidateNested()
    @Type(() => ProductRowDto)
    total: ProductRowDto;

    @ApiProperty({
        description: 'Product set of the contract',
        type: ProductRowSetDto,
        required: false,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => ProductRowSetDto)
    productSet?: ProductRowSetDto;

    @ApiProperty({ description: 'Contract start of the contract' })
    @IsOptional()
    @IsString()
    contractStart?: string;

    @ApiProperty({ description: 'Contract end of the contract' })
    @IsOptional()
    @IsString()
    contractEnd?: string;

    @ApiProperty({ description: 'Contract number of the contract' })
    @IsOptional()
    @IsString()
    contractNumber?: string;

    @ApiProperty({ description: 'Contract create date of the contract' })
    @IsOptional()
    @IsString()
    contractCreateDate?: string;

    @ApiProperty({ description: 'Garant client assigned name of the contract' })
    @IsOptional()
    @IsString()
    garantClientAssignedName?: string;

    @ApiProperty({
        description: 'Garant client assigned email of the contract',
    })
    @IsOptional()
    @IsString()
    garantClientEmail?: string;

    @ApiProperty({ description: 'First pay date of the contract' })
    @IsOptional()
    @IsString()
    firstPayDate?: string;

    @ApiProperty({
        description:
            'Тип клиента. Легаси-конструктор шлёт объект SelectItem {id, code, name, title}, ветка IS_BACK и новый фронт — строку-код. Принимаем обе формы, код достаём через resolveClientTypeCode.',
        oneOf: [
            { type: 'string', enum: Object.values(ClientTypeEnum) },
            { $ref: '#/components/schemas/ClientTypeSelectDto' },
        ],
        example: { id: 0, code: 'org', name: 'Организация Коммерческая' },
    })
    @IsDefined()
    clientType: ClientTypeEnum | ClientTypeSelectDto;

    @ApiProperty({ description: 'BxRQ of the contract', type: BxRqDto })
    @IsObject()
    bxrq: BxRqDto;

    @ApiProperty({
        description: 'Contract specification state of the contract',
        type: ContractSpecificationDto,
    })
    @ValidateNested()
    @Type(() => ContractSpecificationDto)
    contractSpecificationState: ContractSpecificationDto;

    @ApiProperty({
        description: 'Product rows (arows)',
        type: [ProductRowDto],
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ProductRowDto)
    arows: ProductRowDto[];

    @ApiPropertyOptional({
        type: [DocumentVariantDto],
        description:
            'Варианты комплекта, проданные вместе: у каждого свой договор, товары, итог и спецификация, а в `complects` наполнение каждого комплекта. Отчёт печатает товары под названием своего варианта и наполнение под названием комплекта, суммы складывает. Один вариант из нескольких комплектов тоже приходит сюда. Без поля отчёт собирается из `arows`, `total`, `contract` и `contractSpecificationState`',
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DocumentVariantDto)
    variants?: DocumentVariantDto[];

    @ApiProperty({
        description:
            'Поля компании из битрикса, ключованные кодом поля pbx: {op_client_type: {current, field, items}, ...} — именно так их отдаёт formatBxCompanyState. Массив с item.key тоже принимаем ради ветки IS_BACK.',
        type: Object,
    })
    @IsDefined()
    bxCompanyItems: Record<string, unknown> | unknown[];

    @ApiProperty({
        description: 'Bitrix contacts',
        type: [Object],
    })
    @IsObjectArray()
    bxContacts: SupplyReportContactPayload[];

    @ApiProperty({
        description:
            'Поля сделки из битрикса, ключованные кодом поля pbx: {contract_start: {current, field}, ...}. Форма та же, что у bxCompanyItems.',
        type: Object,
    })
    @IsDefined()
    bxDealItems: Record<string, unknown> | unknown[];

    @ApiProperty({
        description:
            'Заполненная менеджером форма отчёта о поставке — те же 15 полей, что отдал init-form, со значениями.',
        type: [Object],
    })
    @IsObjectArray()
    supplyReport: SupplyReportFormPayloadItem[];

    @ApiProperty({
        description: 'Contract provider state',
        type: Object,
    })
    @IsObject()
    contractProviderState: ContractProviderStatePayload;

    @ApiProperty({
        description: 'Contract base state (легаси, не читается)',
        type: Object,
        required: false,
    })
    @IsOptional()
    @IsObject()
    contractBaseState?: unknown;

    @ApiProperty({
        description: 'Contract client state (легаси, не читается)',
        type: Object,
        required: false,
    })
    @IsOptional()
    @IsObject()
    contractClientState?: unknown;

    @ApiProperty({
        description: 'Consalting data',
        type: Object,
        required: false,
    })
    @IsOptional()
    @IsObject()
    consalting?: ConsaltingPayload;

    @ApiProperty({
        description: 'Document price',
        type: Object,
        required: false,
    })
    @IsOptional()
    @IsObject()
    documentPrice?: any;

    // === Поля легаси-payload’а konstruct/supply ===
    // whitelist: true молча срезает всё необъявленное, поэтому то, что фронт
    // реально шлёт, объявлено здесь опциональным: часть уже используется, часть
    // нужна, чтобы не терять контекст при отладке и при переносе логики.

    @ApiPropertyOptional({
        type: String,
        description:
            'Id элемента RPA «Поставка», если отчёт делается из заявки. Пусто при облегчённом пути.',
    })
    @IsOptional()
    @IsString()
    rpa_id?: string;

    @ApiPropertyOptional({
        type: Boolean,
        description: 'Показывать ли набор товаров в документе.',
    })
    @IsOptional()
    @IsBoolean()
    isSetShow?: boolean;

    @ApiPropertyOptional({
        type: Boolean,
        description: 'Признак генерации счёта вместе с отчётом.',
    })
    @IsOptional()
    @IsBoolean()
    isInvoice?: boolean;

    @ApiPropertyOptional({
        type: Boolean,
        description: 'Публичный документ (без реквизитов).',
    })
    @IsOptional()
    @IsBoolean()
    isPublic?: boolean;

    @ApiPropertyOptional({
        type: Boolean,
        description:
            'Признак отчёта о поставке. Легаси шлёт его вместе с supplyReport.',
    })
    @IsOptional()
    @IsBoolean()
    isSupplyReport?: boolean;

    @ApiPropertyOptional({
        type: Boolean,
        description:
            'Дёргать ли внешний хук full/contract/flow. На бэке не используется — хук шлёт сам фронт.',
    })
    @IsOptional()
    @IsBoolean()
    withHook?: boolean;

    @ApiPropertyOptional({
        type: Object,
        description: 'Менеджер отдела продаж, как его собрал конструктор.',
    })
    @IsOptional()
    @IsObject()
    manager?: Record<string, unknown>;

    @ApiPropertyOptional({
        type: Object,
        description: 'Данные счёта.',
    })
    @IsOptional()
    @IsObject()
    invoice?: Record<string, unknown>;

    @ApiPropertyOptional({
        type: [Object],
        description: 'Продукты конструктора (ProductTypesEnum.GARANT).',
    })
    @IsOptional()
    @IsArray()
    // без @Type элементы-объекты стали бы Array (enableImplicitConversion), см. IsObjectArray
    @Type(() => Object)
    products?: Record<string, unknown>[];

    @ApiPropertyOptional({
        type: Object,
        description: 'Состояние блока LegalTech.',
    })
    @IsOptional()
    @IsObject()
    legalTech?: Record<string, unknown>;

    @ApiPropertyOptional({
        type: Object,
        description: 'Текущий комплект конструктора.',
    })
    @IsOptional()
    @IsObject()
    currentComplect?: Record<string, unknown>;

    @ApiPropertyOptional({
        type: String,
        description:
            'Пустые заглушки легаси-payload’а: фронт шлёт document/link/file пустыми строками и заполняет их уже нашим ответом.',
    })
    @IsOptional()
    @IsString()
    document?: string;

    @ApiPropertyOptional({ type: String, description: 'См. document.' })
    @IsOptional()
    @IsString()
    link?: string;

    @ApiPropertyOptional({ type: String, description: 'См. document.' })
    @IsOptional()
    @IsString()
    file?: string;
}
