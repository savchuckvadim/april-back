import { BxRqDto } from '@app/konstructor/document-generate/dto/bx-rq/bx-rq.dto';
import { ContractSpecificationDto } from '@app/konstructor/document-generate/dto/specification/specification.dto';
import { ApiProperty } from '@nestjs/swagger';
import {
    IsArray,
    IsBoolean,
    IsEnum,
    IsNumber,
    IsOptional,
    IsString,
    ValidateNested,
} from 'class-validator';
import { Type } from 'class-transformer';
import { ContractDto } from '@app/konstructor/dto/contract.dto';
import { RegionsDto } from '@app/konstructor/document-generate/dto/region.dto';
import { RegionDto } from '@app/konstructor/document-generate/dto/region.dto';
import { PbxDealDto } from './pbx-deal.dto';
import { PbxCompanyDto } from './pbx-company.dto';
import { SupplyReportDto } from './supply-fields/supply-fields.dto';
import { ClientTypeEnum } from '@app/konstructor/document-generate/type/client.type';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import {
    DocumentVariantDto,
    ProductRowDto,
} from '@app/konstructor/document-generate';
import { SupplyDto } from '@app/konstructor/dto';
import { SalesFlowProperty } from '@app/konstructor/modules/sales-document-flow/dto/sales-flow-fields';
import { ComplectModeEnum } from '@app/konstructor/modules/inner-deal/type/complect-composition.type';

export class ClientTypeDto {
    @ApiProperty({ description: 'Client type', type: String })
    @IsString({ message: 'clientType must be a string' })
    code: ClientTypeEnum;

    @ApiProperty({ description: 'Client type', type: String })
    @IsString({ message: 'clientType must be a string' })
    name: string;
}
export class ContactIdDto {
    @ApiProperty({ description: 'Contacts ID', type: String })
    @IsString({ message: 'contacts must be a string' })
    ID: string;
}

/**
 * Момент, который оформляет заявка:
 * - `supply` — переход из отдела продаж в отдел сервиса (Поставка);
 * - `renewal` — сервис → сервис (Перезаключение).
 *
 * Отличаются названием заявки, флагом продления и подписями в таймлайнах;
 * остальная сборка полей общая. По умолчанию `renewal` — так ручку звал
 * сервисный отдел до появления флага.
 */
export enum InitSupplyFlow {
    SUPPLY = 'supply',
    RENEWAL = 'renewal',
}

/** Файл, приложенный менеджером в конструкторе (легаси слал его multipart-ом). */
export class InitSupplyFileDto {
    @ApiProperty({
        description: 'Код поля формы: current_contract | current_invoice',
    })
    @IsString()
    code: string;

    @ApiProperty({ description: 'Имя файла вместе с расширением' })
    @IsString()
    filename: string;

    @ApiProperty({
        description: 'Содержимое файла в base64, без data:-префикса',
    })
    @IsString()
    base64: string;

    @ApiProperty({
        description:
            'Файл уже записан в поле сделки: конструктор кладёт его туда сразу. ' +
            'Второй раз в сделку он не пишется, в заявку и на Диск идёт как обычно',
        type: Boolean,
        required: false,
    })
    @IsOptional()
    @IsBoolean()
    isStored?: boolean;
}

export class InitSupplyDto {
    @ApiProperty({ description: 'Domain of the supply' })
    @IsString({ message: 'domain must be a string' })
    domain: string;

    @ApiProperty({
        description: 'RPA ID of the supply',
        type: Number,
        nullable: true,
        required: false,
    })
    @IsOptional()
    @IsNumber()
    rpa_id: number | null;

    @ApiProperty({ description: 'ID of the provider', type: Number })
    @IsOptional()
    @IsNumber()
    providerId: number;

    @ApiProperty({
        description: 'User ID of the supply',
        type: Number,
        nullable: true,
        required: false,
    })
    @IsOptional()
    @IsNumber()
    userId: number | null;

    @ApiProperty({
        description: 'Company ID of the supply',
        type: Number,
        nullable: true,
        required: false,
    })
    @IsOptional()
    @IsNumber()
    companyId: number | null;

    @ApiProperty({ description: 'Company name of the supply' })
    @IsOptional()
    @IsString()
    companyName: string = '';

    @ApiProperty({
        description: 'Base deal ID of the supply',
        type: Number,
        nullable: true,
        required: false,
    })
    @IsOptional()
    @IsNumber()
    dealId: number | null;

    @ApiProperty({
        description: 'Service smart ID of the supply',
        type: Number,
        nullable: true,
        required: false,
    })
    @IsOptional()
    @IsNumber()
    serviceSmartId: number | null;

    @ApiProperty({ description: 'Contacts ', type: [ContactIdDto] })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => ContactIdDto)
    bxContacts: ContactIdDto[];

    @ApiProperty({ description: 'Contract ', type: ContractDto })
    @ValidateNested({ message: 'contract must be a valid ContractDto' })
    @Type(() => ContractDto)
    contract: ContractDto;

    @ApiProperty({
        description: 'Contract type',
        enum: CONTRACT_LTYPE,
        enumName: 'CONTRACT_LTYPE',
    })
    @IsEnum(CONTRACT_LTYPE)
    contractType: CONTRACT_LTYPE;

    @ApiProperty({ description: 'Regions ', type: RegionsDto })
    @ValidateNested()
    @Type(() => RegionsDto)
    regions: RegionsDto;

    @ApiProperty({ description: 'Region ', type: RegionDto })
    @ValidateNested()
    @Type(() => RegionDto)
    region: RegionDto;

    @ApiProperty({ description: 'BxRQ of client', type: BxRqDto })
    @ValidateNested({ message: 'bxrq must be a valid BxRqDto' })
    @Type(() => BxRqDto)
    bxrq: BxRqDto;

    @ApiProperty({ description: 'Client type', type: ClientTypeDto })
    @ValidateNested()
    @Type(() => ClientTypeDto)
    clientType: ClientTypeDto;

    @ApiProperty({
        description: 'Contract specification state of the contract',
        type: ContractSpecificationDto,
    })
    @ValidateNested()
    @Type(() => ContractSpecificationDto)
    contractSpecificationState: ContractSpecificationDto;

    @ApiProperty({
        description: 'Supply report form fields',
        type: [SupplyReportDto],
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => SupplyReportDto)
    supplyReport: SupplyReportDto[];

    @ApiProperty({
        description: 'PbxDealDto of the supply report',
        type: PbxDealDto,
    })
    @ValidateNested()
    @Type(() => PbxDealDto)
    bxDealItems: PbxDealDto;

    @ApiProperty({
        description: 'PbxCompanyDto of the supply report',
        type: PbxCompanyDto,
    })
    @ValidateNested({ message: 'bxCompanyItems must be a valid PbxCompanyDto' })
    @Type(() => PbxCompanyDto)
    bxCompanyItems: PbxCompanyDto;

    @ApiProperty({ description: 'File of current supply report', type: String })
    @IsString()
    file: string;

    @ApiProperty({ description: 'Complect arm ids', type: [String] })
    @IsArray({ message: 'complectArmIds must be an array' })
    @IsString({ each: true, message: 'each item must be a string' })
    complectArmIds: string[];

    @ApiProperty({ description: 'Client arm id', type: String })
    @IsString({ message: 'clientArmId must be a string' })
    clientArmId: string;

    @ApiProperty({ description: 'Supply', type: SupplyDto })
    @ValidateNested()
    @Type(() => SupplyDto)
    supply: SupplyDto;

    @ApiProperty({
        description: 'Итоговая строка (массив из одной)',
        type: [ProductRowDto],
    })
    @IsArray()
    @ValidateNested({
        each: true,
        message: 'total must be a valid Array of ProductRowDto',
    })
    @Type(() => ProductRowDto)
    total: ProductRowDto[];

    @ApiProperty({
        description: 'Поставка или перезаключение',
        enum: InitSupplyFlow,
        required: false,
        default: InitSupplyFlow.RENEWAL,
    })
    @IsOptional()
    @IsEnum(InitSupplyFlow)
    flow?: InitSupplyFlow;

    @ApiProperty({
        description:
            'Файлы, приложенные менеджером в конструкторе (договор/счёт). ' +
            'Уходят и в поле RPA, и в поле сделки.',
        type: [InitSupplyFileDto],
        required: false,
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => InitSupplyFileDto)
    files?: InitSupplyFileDto[];

    @ApiProperty({
        description:
            'Участники заявки — варианты комплекта. В ленте заявки на каждого своя запись, на каждый комплект варианта (`complects`) тоже своя, а в поле заявки ссылки на варианты. Один вариант с одним комплектом или без вариантов: одна запись',
        type: [DocumentVariantDto],
        required: false,
    })
    @IsOptional()
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => DocumentVariantDto)
    variants?: DocumentVariantDto[];

    @ApiProperty({
        description:
            'Сколько договоров у вариантов, проданных вместе: single_contract — один на все, multi_contract — у каждого свой. Печатается в общей записи ленты, когда вариантов несколько',
        enum: ComplectModeEnum,
        enumName: 'ComplectMode',
        required: false,
    })
    @IsOptional()
    @IsEnum(ComplectModeEnum)
    compositionMode?: ComplectModeEnum;

    @SalesFlowProperty()
    salesFlow?: boolean;
}
