import { Type } from 'class-transformer';
import {
    IsArray,
    IsBoolean,
    IsEnum,
    IsInt,
    IsNumber,
    IsObject,
    IsOptional,
    IsString,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    ProductRowDto,
    ProductRowSetDto,
    ProductRowSupplyDto,
    PriceDto,
    RegionDto,
    RegionsDto,
    ComplectDto,
    ContractGarantSectionDto,
    DocumentVariantDto,
} from '@app/konstructor/document-generate';
//
import { ClientTypeEnum } from '../../../document-generate/type/client.type';
import { BxRqDto } from '../../../document-generate/dto/bx-rq/bx-rq.dto';
import { ContractSpecificationDto } from '../../../document-generate/dto/specification/specification.dto';
import { CONTRACT_LTYPE } from '../../../document-generate/type/contract.type';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ContractDto } from '../../../dto/contract.dto';
import { SalesFlowProperty } from '../../../modules/sales-document-flow/dto/sales-flow-fields';

class PlacementDto {
    @ApiProperty({ description: 'Placement of the contract' })
    @IsString()
    placement: string;
    @ApiProperty({
        description: 'Options of the placement',
        type: Object,
        additionalProperties: true,
    })
    @IsObject()
    options: { ID: number };
}

export class ContractGenerateDto {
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
        description: 'Supply of the contract',
        type: ProductRowSupplyDto,
    })
    @ValidateNested()
    @Type(() => ProductRowSupplyDto)
    supply: ProductRowSupplyDto;

    @ApiProperty({
        description:
            'Price of the contract (легаси HTML-КП, в договор не идёт)',
        type: PriceDto,
        required: false,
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

    @ApiProperty({
        description: 'Region of the contract',
        type: RegionDto,
        required: false,
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => RegionDto)
    region?: RegionDto;

    @ApiProperty({ description: 'Rows of the contract', type: [ProductRowDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ProductRowDto)
    rows: ProductRowDto[];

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

    @ApiProperty({
        description: 'Contract start of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    contractStart?: string;

    @ApiProperty({
        description: 'Contract end of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    contractEnd?: string;

    @ApiProperty({
        description:
            'Число месяцев действия договора (целое больше нуля). Фронт выбирает его сам: из дат «с–по», иначе из поля срока, иначе из количества. ' +
            'Учитывается у бюджетников на договоре услуг: общая сумма договора = сумма за месяц за одну единицу × contractMonths. ' +
            'Не пришло — прежний расчёт (цена × количество) и запись в лог; не целое или меньше 1 — ошибка валидации.',
        type: Number,
        required: false,
        minimum: 1,
        example: 12,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    contractMonths?: number;

    @ApiProperty({
        description: 'Contract number of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    contractNumber?: string;

    @ApiProperty({
        description: 'Contract create date of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    contractCreateDate?: string;

    @ApiProperty({
        description: 'Garant client assigned name of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    garantClientAssignedName?: string;

    @ApiProperty({
        description: 'Garant client assigned email of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    garantClientEmail?: string;

    @ApiProperty({
        description: 'First pay date of the contract',
        required: false,
    })
    @IsOptional()
    @IsString()
    firstPayDate?: string;

    @ApiProperty({
        description: 'Client type of the contract',
        enum: ClientTypeEnum,
    })
    @IsEnum(ClientTypeEnum)
    clientType: ClientTypeEnum;

    @ApiProperty({
        description:
            'Реквизит клиента; без него договор печатается «рыбой» с прочерками',
        type: BxRqDto,
        required: false,
    })
    @IsOptional()
    @IsObject()
    @ValidateNested()
    @Type(() => BxRqDto)
    bxrq?: BxRqDto;

    @ApiProperty({
        description: 'Contract specification state of the contract',
        type: ContractSpecificationDto,
    })
    @ValidateNested()
    @Type(() => ContractSpecificationDto)
    contractSpecificationState: ContractSpecificationDto;

    @SalesFlowProperty()
    salesFlow?: boolean;

    @ApiPropertyOptional({
        description:
            'Разделы договора по Гарантам общего набора: у каждого Гаранта свой блок спецификации (название, наполнение, Legal Tech, другие сервисы, правовая поддержка, вид размещения, примечание и число доступов). `rowIndex` раздела указывает строку Гаранта в `rows`. Без поля договор печатает одного Гаранта из общей спецификации. Шаблон получает блоки в цикле `{#garants}`',
        type: [ContractGarantSectionDto],
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ContractGarantSectionDto)
    complects?: ContractGarantSectionDto[];

    @ApiPropertyOptional({
        description:
            'Варианты комплекта для режима «все варианты одним договором»: два и больше. У каждого варианта своя спецификация (№1, №2…), стоимость договора общая — сумма вариантов. Срок и вид поставки у вариантов должны совпадать, иначе ответ 400. Строки, наполнение, итог, спецификация, разделы по Гарантам (`complects`) и регионы берутся у каждого варианта свои; верхние `rows`, `total`, `complect` и `complects` в этом режиме не печатаются. Один вариант и пустой список равнозначны запросу без поля. Требуется шаблон с циклом `{#specifications}`, иначе ответ 400',
        type: [DocumentVariantDto],
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DocumentVariantDto)
    variants?: DocumentVariantDto[];
}
