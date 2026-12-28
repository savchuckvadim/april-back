import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsInt, IsOptional, Min } from 'class-validator';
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
}
