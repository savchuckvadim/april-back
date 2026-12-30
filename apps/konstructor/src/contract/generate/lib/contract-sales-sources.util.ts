import type { SalesDocumentSource } from '../../../modules/sales-document-flow/lib/sales-document-source';
import type { ContractGenerateDto } from '../dto/contract-generate.dto';
import { multiSpecificationVariants } from './contract-variants.util';

/**
 * Договор глазами потока продаж. Общий договор на варианты комплекта продаёт
 * их все: по записи на вариант, суммы поток складывает сам. Верхний уровень
 * такого запроса повторяет первый вариант и в счёт не идёт.
 */
export const contractSalesSources = (
    dto: ContractGenerateDto,
): SalesDocumentSource[] =>
    multiSpecificationVariants(dto.variants) ?? [
        {
            supply: dto.supply,
            total: dto.total,
            rows: dto.rows,
            sets: dto.productSet ? { general: [dto.productSet] } : null,
        },
    ];
