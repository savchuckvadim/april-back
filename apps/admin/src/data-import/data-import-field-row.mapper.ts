import type { ImportFieldReportRow } from '@lib/data-import';
import type { DataImportFieldRowDto } from './dto/data-import-fields-response.dto';

/** Строка отчёта → ответ API: цель карты полей наружу называется колонкой. */
export function toDataImportFieldRowDto(
    row: ImportFieldReportRow,
): DataImportFieldRowDto {
    const { target, ...rest } = row;
    return { column: target, ...rest };
}
