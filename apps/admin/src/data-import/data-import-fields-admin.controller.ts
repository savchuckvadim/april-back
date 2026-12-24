import {
    Body,
    Controller,
    Get,
    HttpCode,
    Post,
    Put,
    Query,
} from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import {
    DataImportFieldInstallDto,
    DataImportFieldMappingSaveDto,
    DataImportFieldsListQueryDto,
} from './dto/data-import-fields-request.dto';
import {
    DataImportFieldInstallResponseDto,
    DataImportFieldRowDto,
    DataImportFieldsResponseDto,
} from './dto/data-import-fields-response.dto';
import { toDataImportFieldRowDto } from './data-import-field-row.mapper';
import { DataImportFieldsReportService } from './services/data-import-fields-report.service';
import { DataImportFieldMappingService } from './services/data-import-field-mapping.service';
import { DataImportFieldInstallService } from './services/data-import-field-install.service';

/**
 * Поля «Загрузки данных» kpi-sales по порталам: каждая колонка импорта
 * либо сопоставлена с существующим полем портала (компании или контакта —
 * смотря чья колонка), либо пишет в наше поле (его можно поставить отсюда). Лимиты загрузки правятся
 * штатными ручками настроек портала (`admin/portal/:portalId/app-settings`).
 * Только админка (ai/rules/app-api-surface.md).
 */
@ApiTags('Admin Data Import')
@Controller('admin/data-import/fields')
export class DataImportFieldsAdminController {
    constructor(
        private readonly report: DataImportFieldsReportService,
        private readonly mapping: DataImportFieldMappingService,
        private readonly installer: DataImportFieldInstallService,
    ) {}

    @Get()
    @ApiOperation({
        summary: 'Колонки импорта и поля компании и контакта портала',
        description:
            'По каждой колонке загрузки клиентов: наше поле (стоит ли на ' +
            'портале и его UF-имя), текущее сопоставление из настройки ' +
            'data_import_field_map (жив ли он и подходит ли тип), статус и ' +
            'поля той же сущности (компании или контакта, поле entity) ' +
            'подходящего типа для выбора. В Битрикс только читает ' +
            '(crm.company.fields, crm.contact.fields); refresh=true — ' +
            'модель портала мимо кэшей.',
    })
    @ApiOkResponse({
        type: DataImportFieldsResponseDto,
        description: 'Колонки импорта портала в порядке реестра.',
    })
    async list(
        @Query() query: DataImportFieldsListQueryDto,
    ): Promise<DataImportFieldsResponseDto> {
        const report = await this.report.report(
            query.domain,
            query.refresh === true,
        );
        return { ...report, rows: report.rows.map(toDataImportFieldRowDto) };
    }

    @Put()
    @ApiOperation({
        summary: 'Сопоставить колонку с полем портала или убрать сопоставление',
        description:
            'Сохраняет в настройку data_import_field_map, в какое поле ' +
            'компании или контакта портала импорт пишет колонку. Поле ' +
            'проверяется по порталу среди полей сущности колонки: должно ' +
            'быть и подходить по типу, иначе 400. null — убрать ' +
            'сопоставление (импорт пишет в наше поле).',
    })
    @ApiBody({
        type: DataImportFieldMappingSaveDto,
        description: 'Портал, колонка и UF-имя поля (или null).',
    })
    @ApiOkResponse({
        type: DataImportFieldRowDto,
        description: 'Колонка после сохранения.',
    })
    async saveMapping(
        @Body() dto: DataImportFieldMappingSaveDto,
    ): Promise<DataImportFieldRowDto> {
        const row = await this.mapping.save(
            dto.domain,
            dto.column,
            dto.fieldName,
        );
        return toDataImportFieldRowDto(row);
    }

    @Post('install')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Поставить на портал наше поле колонки',
        description:
            'Ставит наше поле колонки (компании или контакта) штатным ' +
            'установщиком полей этой сущности (поле в Битрикс, запись в ' +
            'модель портала, сброс слепка ' +
            'портала). Идемпотентно: поле уже стоит — 200 без изменений ' +
            '(changed=false). У колонки нет своего поля или на портале есть ' +
            'поле с тем же именем другого типа — 400.',
    })
    @ApiBody({
        type: DataImportFieldInstallDto,
        description: 'Портал и колонка.',
    })
    @ApiOkResponse({
        type: DataImportFieldInstallResponseDto,
        description: 'Итог установки и колонка после неё.',
    })
    async install(
        @Body() dto: DataImportFieldInstallDto,
    ): Promise<DataImportFieldInstallResponseDto> {
        const result = await this.installer.install(dto.domain, dto.column);
        return { ...result, row: toDataImportFieldRowDto(result.row) };
    }
}
