import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsInt, IsOptional, Min, ValidateNested } from 'class-validator';
import { ContractSpecificationLtDto } from '../../../contract/specification-form/dto/contract-specification-form.dto';
import { OfferComplectSectionDto } from './offer-complect-section.dto';

/**
 * Раздел договора по одному Гаранту общего набора: поля раздела наполнения
 * КП (`OfferComplectSectionDto`) и индекс строки этого Гаранта в `rows`.
 *
 * Договор печатает по такому разделу отдельный блок спецификации для каждого
 * Гаранта набора («Офис + Юрист + Legal Tech + консалтинг»): название берётся
 * из `title`, наполнение — из `complect`, а вид размещения, примечание к нему
 * и число доступов — из строки `rows[rowIndex]` после дополнения текстами
 * поставок.
 *
 * Заявка на поставку и отчёт о поставке печатают по этим же разделам
 * наполнение каждого комплекта, а по `lt` его бесплатный и платный Legal Tech.
 */
export class ContractGarantSectionDto extends OfferComplectSectionDto {
    @ApiPropertyOptional({
        description:
            'Индекс строки этого Гаранта в `rows` (с нуля). По ней берутся вид размещения, примечание к нему и число доступов Гаранта. Без индекса эти три поля печатаются из общей спецификации договора',
        type: Number,
        minimum: 0,
        example: 0,
    })
    @IsOptional()
    @IsInt()
    @Min(0)
    rowIndex?: number;

    @ApiPropertyOptional({
        type: ContractSpecificationLtDto,
        description:
            'Legal Tech этого комплекта: бесплатная часть и платные пакеты со своим составом. По нему заявка на поставку и отчёт о поставке печатают «Бесплатный» и «Платный Legal Tech» комплекта. Без поля сервисы группы Legal Tech печатаются одним списком',
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => ContractSpecificationLtDto)
    lt?: ContractSpecificationLtDto;
}
