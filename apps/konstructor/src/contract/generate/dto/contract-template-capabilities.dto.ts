import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { IsEnum, IsNumber, IsOptional, IsString } from 'class-validator';
import { ClientTypeEnum } from '../../../document-generate/type/client.type';
import { CONTRACT_LTYPE } from '../../../document-generate/type/contract.type';
import { SupplyTypeEnum } from '../../../document-generate/type/supply.type';
import type { ContractTemplateCapabilitiesResult } from '../type/contract-generate.type';

/**
 * Запрос возможностей шаблона договора: те же признаки выбора шаблона, что у
 * `POST contract/generate` (домен, поставщик, тип договора, тип клиента, вид
 * поставки). По ним выбирается тот же шаблон, который поедет в договор.
 */
export class ContractTemplateCapabilitiesRequestDto {
    @ApiProperty({
        description: 'Домен портала — из него выводится портал',
        example: 'gsr.bitrix24.ru',
    })
    @IsString()
    domain: string;

    @ApiProperty({ description: 'ID поставщика (providerId генерации)' })
    @IsNumber()
    providerId: number;

    @ApiProperty({
        description: 'Вид договора',
        enum: CONTRACT_LTYPE,
        enumName: 'CONTRACT_LTYPE',
    })
    @IsEnum(CONTRACT_LTYPE)
    contractType: CONTRACT_LTYPE;

    @ApiProperty({
        description: 'Тип клиента',
        enum: ClientTypeEnum,
        enumName: 'ClientType',
    })
    @IsEnum(ClientTypeEnum)
    clientType: ClientTypeEnum;

    @ApiPropertyOptional({
        description:
            'Вид поставки (supply.type генерации). Без него подходят только шаблоны «для любого вида поставки»',
        enum: SupplyTypeEnum,
        enumName: 'SupplyTypeEnum',
    })
    @IsOptional()
    @IsEnum(SupplyTypeEnum)
    supplyType?: SupplyTypeEnum;
}

/** Какие циклы содержит шаблон договора. */
export class ContractTemplateCapabilitiesDto
    implements ContractTemplateCapabilitiesResult
{
    @ApiProperty({
        description: 'ID строки шаблона в справочнике шаблонов договоров',
        type: String,
        example: '42',
    })
    templateId: string;

    @ApiProperty({
        description:
            'В шаблоне есть цикл `{#specifications}`: он печатает несколько спецификаций, режим «все варианты одним договором» доступен',
    })
    supportsSpecifications: boolean;

    @ApiProperty({
        description:
            'В шаблоне есть цикл `{#garants}`: он печатает отдельный блок спецификации на каждый Гарант набора',
    })
    supportsGarants: boolean;

    @ApiProperty({
        description:
            'В шаблоне есть цикл `{#products}`: он печатает строки товаров таблицей',
    })
    supportsProductRows: boolean;
}
