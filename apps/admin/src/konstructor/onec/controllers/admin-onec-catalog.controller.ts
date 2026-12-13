import {
    BadRequestException,
    Body,
    Controller,
    Get,
    Logger,
    NotFoundException,
    Param,
    ParseUUIDPipe,
    Patch,
    Post,
    Put,
    Query,
    UploadedFile,
    UseInterceptors,
} from '@nestjs/common';
import { FileInterceptor } from '@nestjs/platform-express';
import {
    ApiBearerAuth,
    ApiBody,
    ApiConsumes,
    ApiOkResponse,
    ApiOperation,
    ApiTags,
} from '@nestjs/swagger';
import { Role, Roles } from '@lib/auth';
import { pageResult, resolvePage } from '@lib/shared';
import {
    OnecCatalogItem,
    OnecCatalogService,
} from '@app/konstructor/modules/onec-catalog';
import {
    AdminOnecCatalogImportDto,
    AdminOnecCatalogItemDto,
    AdminOnecCatalogItemPatchDto,
    AdminOnecCatalogListDto,
    AdminOnecCatalogQueryDto,
    AdminOnecCatalogSummaryDto,
    AdminOnecCountDto,
    AdminOnecImportReportDto,
    AdminOnecMappingRowDto,
    AdminOnecMappingsQueryDto,
    AdminOnecMappingWriteDto,
    AdminOnecPortalQueryDto,
} from '../dto/admin-onec-catalog.dto';

const PAGE = { pageSize: 100, maxPageSize: 500 };

const toItemDto = (item: OnecCatalogItem): AdminOnecCatalogItemDto => ({
    id: item.id,
    catalog: item.catalog,
    itemKey: item.itemKey,
    guid: item.guid,
    code: item.code,
    name: item.name,
    synonym: item.synonym,
    isFolder: item.isFolder,
    inn: item.inn,
    kpp: item.kpp,
    position: item.position,
    removed: Boolean(item.removedAt),
});

/**
 * Справочники 1С портала и соответствия нашему каталогу: загрузка выгрузки
 * бухгалтера, ручная правка, автоподбор. По соответствиям детализация счёта
 * для 1С отдаёт GUID. Доступ — SUPER_USER.
 */
@ApiTags('Admin Konstructor 1C')
@ApiBearerAuth()
@Roles(Role.SUPER_USER)
@Controller('admin/konstructor/onec')
export class AdminOnecCatalogController {
    private readonly logger = new Logger(AdminOnecCatalogController.name);

    constructor(private readonly catalog: OnecCatalogService) {}

    @Get('catalog/summary')
    @ApiOperation({
        summary: 'Справочники 1С портала: сколько элементов, удалённых, папок',
    })
    @ApiOkResponse({ type: [AdminOnecCatalogSummaryDto] })
    summary(
        @Query() query: AdminOnecPortalQueryDto,
    ): Promise<AdminOnecCatalogSummaryDto[]> {
        return this.catalog.summary(query.portalId);
    }

    @Get('catalog')
    @ApiOperation({
        summary: 'Элементы справочников 1С',
        description:
            'Поиск по имени, коду, guid; фильтр по справочнику; удалённые из выгрузки — по флагу.',
    })
    @ApiOkResponse({ type: AdminOnecCatalogListDto })
    async list(
        @Query() query: AdminOnecCatalogQueryDto,
    ): Promise<AdminOnecCatalogListDto> {
        const window = resolvePage(query, PAGE);
        const slice = await this.catalog.listItems(
            query.portalId,
            {
                catalog: query.catalog ?? null,
                search: query.search ?? null,
                includeRemoved: query.includeRemoved ?? false,
            },
            window,
        );
        return pageResult(slice, window, toItemDto);
    }

    @Post('catalog/import')
    @UseInterceptors(FileInterceptor('file'))
    @ApiConsumes('multipart/form-data')
    @ApiOperation({
        summary: 'Загрузить выгрузку справочников 1С (JSON)',
        description:
            'Формат выгрузки бухгалтера (ai/accountant/0412): «справочник → записи guid/code/name». BOM срезается. Новые добавляются, изменённые обновляются, исчезнувшие помечаются удалёнными (не стираются), вернувшиеся восстанавливаются. Элемент с новым guid, но тем же кодом и именем забирает соответствия исчезнувшего. dryRun=true — только отчёт.',
    })
    @ApiBody({
        schema: {
            type: 'object',
            required: ['file', 'portalId'],
            properties: {
                file: { type: 'string', format: 'binary' },
                portalId: { type: 'integer' },
                dryRun: { type: 'boolean', default: true },
            },
        },
    })
    @ApiOkResponse({ type: AdminOnecImportReportDto })
    async import(
        @UploadedFile() file: Express.Multer.File | undefined,
        @Body() dto: AdminOnecCatalogImportDto,
    ): Promise<AdminOnecImportReportDto> {
        const dryRun = dto.dryRun ?? false;
        this.logger.log(
            `Справочники 1С, портал ${dto.portalId}: файл ${file?.originalname ?? 'НЕ ПЕРЕДАН'}, ${file?.buffer.length ?? 0} байт, ${dryRun ? 'пробный прогон' : 'ЗАПИСЬ'}`,
        );
        if (!file) {
            throw new BadRequestException('Файл не передан (поле file)');
        }
        try {
            const report = await this.catalog.import(
                dto.portalId,
                file.buffer,
                dryRun,
            );
            return {
                ...report,
                sections: [...report.sections],
                unknownCatalogs: [...report.unknownCatalogs],
                skipped: [...report.skipped],
                movedMappings: [...report.movedMappings],
            };
        } catch (error) {
            throw new BadRequestException(
                error instanceof Error ? error.message : String(error),
            );
        }
    }

    @Patch('catalog/:id')
    @ApiOperation({
        summary:
            'Поправить элемент справочника руками (имя, код, восстановить)',
    })
    @ApiOkResponse({ type: AdminOnecCatalogItemDto })
    async patch(
        @Param('id', new ParseUUIDPipe()) id: string,
        @Body() dto: AdminOnecCatalogItemPatchDto,
    ): Promise<AdminOnecCatalogItemDto> {
        const item = await this.catalog.updateItem(dto.portalId, id, {
            name: dto.name,
            code: dto.code,
            restore: dto.restore,
        });
        if (!item) {
            throw new NotFoundException(
                `Элемент ${id} не найден на портале ${dto.portalId}`,
            );
        }
        return toItemDto(item);
    }

    @Get('mappings')
    @ApiOperation({
        summary: 'Соответствия типа: наши записи, текущий выбор, подсказки',
        description:
            'Для каждой нашей записи — ячейки по справочникам 1С (у поставки четыре: носитель, размещение, доставка, периодичность; у блока одна — в каком из четырёх справочников блоков он лежит). current — выбранный элемент, suggestion — подсказка автоподбора (имя, ИНН, правило вида договора).',
    })
    @ApiOkResponse({ type: [AdminOnecMappingRowDto] })
    async mappings(
        @Query() query: AdminOnecMappingsQueryDto,
    ): Promise<AdminOnecMappingRowDto[]> {
        const rows = await this.catalog.mappingRows(
            query.portalId,
            query.entityType,
        );
        return rows.map(row => ({ ...row, cells: [...row.cells] }));
    }

    @Put('mappings')
    @ApiOperation({
        summary: 'Записать соответствия руками (itemKey null — снять)',
    })
    @ApiOkResponse({ type: AdminOnecCountDto })
    async writeMappings(
        @Body() dto: AdminOnecMappingWriteDto,
    ): Promise<AdminOnecCountDto> {
        return {
            count: await this.catalog.writeMappings(
                dto.portalId,
                dto.entityType,
                dto.changes.map(change => ({
                    entityCode: change.entityCode,
                    catalog: change.catalog,
                    itemKey: change.itemKey ?? null,
                })),
            ),
        };
    }

    @Post('mappings/auto')
    @ApiOperation({
        summary: 'Заполнить пустые соответствия подсказками',
        description:
            'Выбранное руками не трогается; заполненное подсказкой помечается source = auto.',
    })
    @ApiOkResponse({ type: AdminOnecCountDto })
    async autoFill(
        @Body() dto: AdminOnecMappingsQueryDto,
    ): Promise<AdminOnecCountDto> {
        return {
            count: await this.catalog.autoFill(dto.portalId, dto.entityType),
        };
    }
}
