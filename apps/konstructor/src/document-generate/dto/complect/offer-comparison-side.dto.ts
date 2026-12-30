import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, ValidateNested } from 'class-validator';
import { ProductRowDto } from '../product-row/product-row.dto';
import { OfferComplectSectionDto } from './offer-complect-section.dto';

/** Таблица сравнивает ровно два наполнения: левая и правая колонки */
export const COMPARISON_SIDES = 2;

/**
 * Одна колонка таблицы сравнения двух наполнений: название комплекта, подпись
 * поставки и его группы инфоблоков (как у раздела наполнения по комплектам) и
 * необязательный итог набора.
 *
 * Стороны выбирает клиент: общий набор и набор для сравнения или два варианта
 * сделки. Бэк сопоставляет блоки по коду, названия берёт из каталога теми же
 * правилами, что и само наполнение.
 */
export class OfferComparisonSideDto extends OfferComplectSectionDto {
    @ApiPropertyOptional({
        type: ProductRowDto,
        description:
            'Итог набора этой стороны: та же строка, что `total` запроса, посчитанная по набору. По ней под составом печатается строка «Стоимость»: сумма и срок. Без поля у обеих сторон строки «Стоимость» нет',
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => ProductRowDto)
    total?: ProductRowDto;
}
