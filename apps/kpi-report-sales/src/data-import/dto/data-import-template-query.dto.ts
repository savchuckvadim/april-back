import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional } from 'class-validator';

export const DATA_IMPORT_TEMPLATE_FORMATS = ['xlsx', 'csv'] as const;
export type DataImportTemplateFormat =
    (typeof DATA_IMPORT_TEMPLATE_FORMATS)[number];
export const DATA_IMPORT_TEMPLATE_FORMAT = {
    xlsx: 'xlsx',
    csv: 'csv',
} as const satisfies Record<DataImportTemplateFormat, DataImportTemplateFormat>;

/** Формат шаблона загрузки клиентов. */
export class DataImportTemplateQueryDto {
    @ApiPropertyOptional({
        description:
            'Формат шаблона: xlsx — таблица Excel с листом пояснений (по ' +
            'умолчанию), csv — заголовки и строка-пример через «;» в UTF-8.',
        enum: DATA_IMPORT_TEMPLATE_FORMATS,
        default: DATA_IMPORT_TEMPLATE_FORMAT.xlsx,
        example: DATA_IMPORT_TEMPLATE_FORMAT.csv,
    })
    @IsOptional()
    @IsIn(DATA_IMPORT_TEMPLATE_FORMATS)
    format?: DataImportTemplateFormat;
}
