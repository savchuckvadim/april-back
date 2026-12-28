import {
    Controller,
    Get,
    Post,
    Body,
    Patch,
    Param,
    Delete,
    Query,
    UploadedFile,
    UseInterceptors,
    Res,
    Put,
} from '@nestjs/common';
import { SyncWordTemplatePortalsDto } from '../dtos/sync-word-template-portals.dto';
import { OfferTemplatePortalResponseDto } from '../../portal/dtos/offer-template-portal-response.dto';
import { FileInterceptor } from '@nestjs/platform-express';
import { Response } from 'express';
import {
    ApiOperation,
    ApiResponse,
    ApiTags,
    ApiConsumes,
    ApiBody,
    ApiProduces,
} from '@nestjs/swagger';
import { TemplateEditorProtected } from '../../../template-access';
import { WordTemplateService } from '../services/word-template.service';
import { DownloadTemplateService } from '../services/download-template.service';
import { WordTemplatePreviewService } from '../services/word-template-preview.service';
import {
    CreateWordTemplateBodyDto,
    CreateWordTemplateMultipartDto,
    CreateWordTemplateResponseDto,
} from '../dtos/create-word-template.dto';
import { UpdateWordTemplateDto } from '../dtos/update-word-template.dto';
import {
    WordTemplateIdParamsDto,
    WordTemplatePortalIdParamsDto,
    WordTemplateUserPortalParamsDto,
} from '../dtos/word-template-params.dto';
import { WordTemplateQueryDto } from '../dtos/find-all-word-template.dto';
import {
    UserSelectedResponseDto,
    UserSelectedTemplateSummaryDto,
    WordTemplateDto,
    WordTemplateSummaryDto,
} from '../dtos/word-template.dto';
import { randomUUID } from 'crypto';
import { OfferTemplateVisibility } from '../../offer-template';

/**
 * set default
 * default может установить для шаблонов public только суперюзер
 * с пометкой is_default: true может быть только один шаблон в группе
 *
 *  default может установить для шаблонов portal любой user
 *

 */
@ApiTags('Konstructor Word Template')
@Controller('word-templates')
export class WordTemplateController {
    constructor(
        private readonly wordTemplateService: WordTemplateService,
        private readonly downloadTemplateService: DownloadTemplateService,
        private readonly previewService: WordTemplatePreviewService,
    ) {}

    @ApiOperation({
        summary: 'Create word template',
        description: 'Create a new word template with DOCX file upload',
    })
    @ApiResponse({
        status: 201,
        description: 'Word template created successfully',
        type: CreateWordTemplateResponseDto,
    })
    @TemplateEditorProtected()
    @Post()
    @UseInterceptors(FileInterceptor('file'))
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        type: CreateWordTemplateMultipartDto,
    })
    async createWordTemplate(
        @UploadedFile() file: Express.Multer.File,
        @Body() createDto: CreateWordTemplateBodyDto,
    ): Promise<CreateWordTemplateResponseDto> {
        const uuid = randomUUID();

        const code = `offer-word-${uuid}`;
        return await this.wordTemplateService.create(
            {
                ...createDto,
                code,
            },
            file,
        );
    }

    @ApiOperation({
        summary: 'Get all word template summaries',
        description: 'Get all word template summaries with optional filters',
    })
    @ApiResponse({
        status: 200,
        description: 'List of word template summaries',
        type: [WordTemplateSummaryDto],
    })
    @Get()
    async findAllWordTemplates(
        @Query() query?: WordTemplateQueryDto,
    ): Promise<WordTemplateSummaryDto[]> {
        const filters: Partial<WordTemplateQueryDto> = {};
        const {
            visibility,
            portal_id,
            is_active,
            search,
            agent_id,
            client_type,
            supply_type,
        } = query || {};
        if (visibility) filters.visibility = visibility;
        if (portal_id) filters.portal_id = portal_id;
        if (is_active !== undefined) filters.is_active = is_active === true;
        if (search) filters.search = search;
        // Привязки шаблона. Без этой передачи параметры проходят валидацию и
        // попадают в OpenAPI, но до сервиса не доезжают — фильтр молча
        // игнорируется, хотя репозиторий его уже умеет.
        if (agent_id) filters.agent_id = agent_id;
        if (client_type) filters.client_type = client_type;
        if (supply_type) filters.supply_type = supply_type;

        const templates = await this.wordTemplateService.findMany(filters);
        return templates.map(t => new WordTemplateSummaryDto(t));
    }

    @ApiOperation({
        summary: 'Get public word templates',
        description: 'Get all public word templates',
    })
    @ApiResponse({
        status: 200,
        description: 'List of public word templates',
        type: [WordTemplateSummaryDto],
    })
    @Get('public')
    async findPublic(): Promise<WordTemplateSummaryDto[]> {
        const templates = await this.wordTemplateService.findPublic();
        return templates;
    }

    @ApiOperation({
        summary: 'Get word templates by portal',
        description: 'Get all word templates for a specific portal',
    })
    @ApiResponse({
        status: 200,
        description: 'List of word templates for portal',
        type: [WordTemplateSummaryDto],
    })
    @Get('portal/:portal_id')
    async findByPortal(
        @Param() params: WordTemplatePortalIdParamsDto,
    ): Promise<WordTemplateSummaryDto[]> {
        const templates = await this.wordTemplateService.findPortalTemplates(
            BigInt(params.portal_id),
        );
        return templates;
    }

    @ApiOperation({
        summary: 'Get user word templates',
        description:
            'Get all word templates available for a specific user in a portal',
    })
    @ApiResponse({
        status: 200,
        description: 'List of user word templates',
        type: UserSelectedResponseDto,
    })
    @Get('user/:user_id/portal/:portal_id')
    async findUserTemplates(
        @Param() params: WordTemplateUserPortalParamsDto,
    ): Promise<UserSelectedResponseDto> {
        const templates = await this.wordTemplateService.findUserTemplates(
            BigInt(params.user_id),
            BigInt(params.portal_id),
        );
        const result = {
            templates: templates.templates.map(t => ({
                id: String(t.id), // Преобразуем BigInt в string
                name: t.name,
                visibility: t.visibility as OfferTemplateVisibility,
                is_default: t.is_default,
                type: t.type,
                code: t.code,
                is_active: t.is_active,
                is_archived: t.is_archived,
                user_id: t.user_id,
                counter: t.counter,
                template_url: t.template_url,
                created_at: t.created_at,
                tags: t.tags,
                portal_id: t.portal_id,
            })),
            selected: templates.selected.map(
                t => new UserSelectedTemplateSummaryDto(t),
            ),
        };

        return result;
    }

    @ApiOperation({
        summary: 'Get word template by id',
        description: 'Get word template by id',
    })
    @ApiResponse({
        status: 200,
        description: 'Word template details',
        type: WordTemplateDto,
    })
    @ApiOperation({
        summary: 'Get word template by id',
        description: 'Get word template by id',
    })
    @ApiResponse({
        status: 200,
        description: 'Word template details',
        type: WordTemplateDto,
    })
    @Get(':id')
    async findOne(
        @Param() params: WordTemplateIdParamsDto,
    ): Promise<WordTemplateDto> {
        const template = await this.wordTemplateService.findById(
            BigInt(params.id),
        );

        return template as WordTemplateDto;
    }

    @ApiOperation({
        summary: 'Download word template file',
        description: 'Download the DOCX template file by template ID',
    })
    @ApiResponse({
        status: 200,
        description: 'File download',
        schema: {
            type: 'string',
            format: 'binary',
        },
    })
    @ApiProduces(
        'application/vnd.openxmlformats-officedocument.wordprocessingml.document',
    )
    @Get(':id/download')
    async downloadTemplate(
        @Param() params: WordTemplateIdParamsDto,
        @Res({ passthrough: true }) res: Response,
    ): Promise<void> {
        await this.downloadTemplateService.downloadById(params.id, res);
    }

    @ApiOperation({
        summary: 'Превью шаблона для магазина шаблонов',
        description:
            'Своя картинка (PNG/JPEG/WebP), если загружена; иначе PDF первой страницы, собранный по шаблону ' +
            'на образце «Гарант-Офис». Кэш по содержимому файла шаблона: замена файла даёт новое превью.',
    })
    @ApiResponse({ status: 200, description: 'application/pdf или image/*' })
    @ApiResponse({
        status: 422,
        description: 'Шаблон не собирается на образце данных',
    })
    @Get(':id/preview')
    async preview(
        @Param() params: WordTemplateIdParamsDto,
        @Res({ passthrough: true }) res: Response,
    ): Promise<void> {
        const preview = await this.previewService.getPreview(BigInt(params.id));
        res.setHeader('Content-Type', preview.contentType);
        res.setHeader('Content-Length', preview.content.length.toString());
        res.setHeader('Cache-Control', 'private, max-age=300');
        res.end(preview.content);
    }

    @ApiOperation({
        summary: 'Загрузить своё превью шаблона',
        description:
            'Картинка PNG, JPEG или WebP — заменяет сгенерированное превью.',
    })
    @ApiResponse({ status: 200, type: Boolean })
    @TemplateEditorProtected()
    @Put(':id/preview')
    @UseInterceptors(
        FileInterceptor('file', { limits: { fileSize: 3 * 1024 * 1024 } }),
    )
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        schema: {
            type: 'object',
            properties: { file: { type: 'string', format: 'binary' } },
            required: ['file'],
        },
    })
    async uploadPreview(
        @Param() params: WordTemplateIdParamsDto,
        @UploadedFile() file: Express.Multer.File,
    ): Promise<boolean> {
        await this.previewService.saveManual(BigInt(params.id), file);
        return true;
    }

    @ApiOperation({
        summary: 'Убрать своё превью шаблона',
        description: 'Возвращает сгенерированное превью.',
    })
    @ApiResponse({ status: 200, type: Boolean })
    @TemplateEditorProtected()
    @Delete(':id/preview')
    async removePreview(
        @Param() params: WordTemplateIdParamsDto,
    ): Promise<boolean> {
        await this.previewService.removeManual(BigInt(params.id));
        return true;
    }

    @ApiOperation({
        summary: 'Update word template',
        description: 'Update word template (optionally upload new DOCX file)',
    })
    @ApiResponse({
        status: 200,
        description: 'Word template updated successfully',
        type: WordTemplateDto,
    })
    @TemplateEditorProtected()
    @Put(':id')
    @UseInterceptors(FileInterceptor('file'))
    @ApiConsumes('multipart/form-data')
    @ApiBody({
        type: UpdateWordTemplateDto,
    })
    async update(
        @Param() params: WordTemplateIdParamsDto,
        @Body() updateDto: UpdateWordTemplateDto,
        @UploadedFile() file?: Express.Multer.File,
    ): Promise<WordTemplateDto> {
        const template = await this.wordTemplateService.update(
            BigInt(params.id),
            updateDto,
            file,
        );
        return template as WordTemplateDto;
    }

    @ApiOperation({
        summary: 'Delete word template',
        description: 'Delete word template and its DOCX file',
    })
    @ApiResponse({
        status: 200,
        type: Boolean,
        description: 'Word template deleted successfully',
    })
    @TemplateEditorProtected()
    @Delete(':id')
    async remove(@Param() params: WordTemplateIdParamsDto): Promise<boolean> {
        return await this.wordTemplateService.delete(BigInt(params.id));
    }

    @ApiOperation({
        summary: 'Архивировать шаблон (GET, легаси)',
        deprecated: true,
    })
    @ApiResponse({ status: 200, type: Boolean })
    @TemplateEditorProtected()
    @Get(':id/archive')
    async archive(@Param() params: WordTemplateIdParamsDto): Promise<boolean> {
        return await this.wordTemplateService.archive(BigInt(params.id));
    }

    @ApiOperation({
        summary: 'Вернуть шаблон из архива (GET, легаси)',
        deprecated: true,
    })
    @ApiResponse({ status: 200, type: Boolean })
    @TemplateEditorProtected()
    @Get(':id/unarchive')
    async unarchive(
        @Param() params: WordTemplateIdParamsDto,
    ): Promise<boolean> {
        return await this.wordTemplateService.unarchive(BigInt(params.id));
    }

    @ApiOperation({
        summary: 'Архивировать шаблон (PATCH)',
        description:
            'Та же операция, что GET :id/archive, но без мутирующего GET — ' +
            'его может дёрнуть предпросмотр ссылки или краулер. GET оставлен ради легаси-фронта.',
    })
    @ApiResponse({ status: 200, type: Boolean })
    @TemplateEditorProtected()
    @Patch(':id/archive')
    async archivePatch(
        @Param() params: WordTemplateIdParamsDto,
    ): Promise<boolean> {
        return await this.wordTemplateService.archive(BigInt(params.id));
    }

    @ApiOperation({ summary: 'Вернуть шаблон из архива (PATCH)' })
    @ApiResponse({ status: 200, type: Boolean })
    @TemplateEditorProtected()
    @Patch(':id/unarchive')
    async unarchivePatch(
        @Param() params: WordTemplateIdParamsDto,
    ): Promise<boolean> {
        return await this.wordTemplateService.unarchive(BigInt(params.id));
    }

    @ApiOperation({
        summary: 'Set word template as active/inactive',
        description: 'Set word template active status',
    })
    @ApiResponse({
        status: 200,
        description: 'Word template active status updated',
        type: WordTemplateDto,
    })
    @TemplateEditorProtected()
    @Patch(':id/active')
    async setActiveWordTemplate(
        @Param() params: WordTemplateIdParamsDto,
        @Body('is_active') is_active: boolean,
    ): Promise<WordTemplateDto> {
        const template = await this.wordTemplateService.setActive(
            BigInt(params.id),
            is_active,
        );
        return template as WordTemplateDto;
    }

    @ApiOperation({
        summary: 'Set word template as default',
        description: 'Set word template as default template',
    })
    @ApiResponse({
        status: 200,
        description: 'Word template default status updated',
        type: WordTemplateDto,
    })
    @TemplateEditorProtected()
    @Patch(':id/default')
    async setDefault(
        @Param() params: WordTemplateIdParamsDto,
        @Body('is_default') is_default: boolean,
    ): Promise<WordTemplateDto> {
        const template = await this.wordTemplateService.setDefault(
            BigInt(params.id),
            is_default,
        );
        return template as WordTemplateDto;
    }
    @ApiOperation({
        summary: 'Синхронизировать привязки шаблона к порталам',
        description:
            'Принимает ПОЛНЫЙ список порталов: недостающие привязки создаются ' +
            '(активными), лишние удаляются, существующие не трогаются. ' +
            'Пустой список снимает все привязки. Под мультиселект порталов в админке.',
    })
    @ApiResponse({ status: 200, type: [OfferTemplatePortalResponseDto] })
    @TemplateEditorProtected()
    @Put(':id/portals')
    async syncPortals(
        @Param() params: WordTemplateIdParamsDto,
        @Body() dto: SyncWordTemplatePortalsDto,
    ): Promise<OfferTemplatePortalResponseDto[]> {
        const bindings = await this.wordTemplateService.syncPortals(
            BigInt(params.id),
            dto.portal_ids,
        );
        return bindings.map(binding =>
            OfferTemplatePortalResponseDto.fromEntity(binding),
        );
    }
}
