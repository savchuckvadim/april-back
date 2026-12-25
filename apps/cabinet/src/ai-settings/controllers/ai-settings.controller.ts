import {
    Body,
    Controller,
    Delete,
    Get,
    HttpCode,
    Post,
    Query,
} from '@nestjs/common';
import {
    ApiBody,
    ApiOkResponse,
    ApiOperation,
    ApiParam,
    ApiTags,
} from '@nestjs/swagger';
import { KnowledgeKindInfo, KnowledgeKindInfoDto } from '@lib/ai-rag';
import { CabinetAccess, CabinetCtx, type CabinetContext } from '@lib/cabinet';
import { AiSettingsService } from '../services/ai-settings.service';
import {
    AiSettingsCallTypesResponseDto,
    AiSettingsDocumentContentDto,
    AiSettingsDocumentDto,
    AiSettingsDocumentQueryDto,
    AiSettingsListQueryDto,
    AiSettingsMutationResponseDto,
    AiSettingsPortalDto,
    AiSettingsUpsertDto,
} from '../dto/ai-settings.dto';

const PORTAL_PARAM = {
    name: 'portalId',
    description: 'ID портала.',
    example: 12,
};

/**
 * Кабинет клиента: владелец портала управляет СВОИМИ AI-материалами
 * (клиентский слой базы знаний портала). Общие материалы April — только
 * чтение. Доступ — гард кабинета: владелец портала `:portalId` или
 * администратор April; портал — из контекста кабинета.
 */
@ApiTags('Кабинет клиента: материалы AI')
@Controller('ai-settings')
export class AiSettingsController {
    constructor(private readonly aiSettings: AiSettingsService) {}

    // Портала в адресе нет — нет и уровня владельца: список сам оставляет
    // только порталы, где пришедший владелец.
    @Get('portals')
    @CabinetAccess('member')
    @ApiOperation({
        summary: 'Мои порталы',
        description:
            'Порталы, где учётка — действующий владелец: материалы каких порталов можно открыть. Администратор April открывает портал сразу по номеру, список у него пуст.',
    })
    @ApiOkResponse({
        type: [AiSettingsPortalDto],
        description: 'Порталы владельца.',
    })
    async portals(
        @CabinetCtx() ctx: CabinetContext,
    ): Promise<AiSettingsPortalDto[]> {
        return this.aiSettings.getPortals(ctx);
    }

    @Get('portals/:portalId/kinds')
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Разделы материалов',
        description:
            'Реестр разделов базы знаний с названиями и описаниями — что ' +
            'можно настроить (инструкция классификатора, материалы по типам ' +
            'звонков, реестр типов и т.д.).',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({
        type: [KnowledgeKindInfoDto],
        description: 'Разделы, которые владелец может править.',
    })
    kinds(): readonly KnowledgeKindInfo[] {
        return this.aiSettings.kinds();
    }

    @Get('portals/:portalId/documents')
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Документы раздела',
        description:
            'Клиентские документы портала (editable=true) + общие материалы ' +
            'April (только чтение) — полная картина того, что попадёт в анализ.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({
        type: [AiSettingsDocumentDto],
        description: 'Документы портала и общие материалы раздела.',
    })
    async documents(
        @CabinetCtx() ctx: CabinetContext,
        @Query() query: AiSettingsListQueryDto,
    ): Promise<AiSettingsDocumentDto[]> {
        return this.aiSettings.listDocuments(ctx, query.kind);
    }

    @Get('portals/:portalId/document')
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Текст документа',
        description: 'Извлечённый текст документа (клиентского или общего).',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({
        type: AiSettingsDocumentContentDto,
        description: 'Документ с текстом.',
    })
    async document(
        @CabinetCtx() ctx: CabinetContext,
        @Query() query: AiSettingsDocumentQueryDto,
    ): Promise<AiSettingsDocumentContentDto> {
        return this.aiSettings.readDocument(ctx, query.kind, query.fileName);
    }

    @Post('portals/:portalId/document')
    @HttpCode(200)
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Сохранить документ',
        description:
            'Сохраняет/перезаписывает КЛИЕНТСКИЙ документ (текстом). ' +
            'Клиентский слой перекрывает общие материалы для этого портала.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiBody({
        type: AiSettingsUpsertDto,
        description: 'Раздел, имя файла и текст документа.',
    })
    @ApiOkResponse({
        type: AiSettingsMutationResponseDto,
        description: 'Документ сохранён.',
    })
    async upsert(
        @CabinetCtx() ctx: CabinetContext,
        @Body() dto: AiSettingsUpsertDto,
    ): Promise<AiSettingsMutationResponseDto> {
        await this.aiSettings.upsertDocument(ctx, dto);
        return { success: true, fileName: dto.fileName };
    }

    @Delete('portals/:portalId/document')
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Удалить документ',
        description: 'Удаляет СТРОГО клиентский документ этого портала.',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({
        type: AiSettingsMutationResponseDto,
        description: 'Документ удалён.',
    })
    async remove(
        @CabinetCtx() ctx: CabinetContext,
        @Query() query: AiSettingsDocumentQueryDto,
    ): Promise<AiSettingsMutationResponseDto> {
        await this.aiSettings.deleteDocument(ctx, query.kind, query.fileName);
        return { success: true, fileName: query.fileName };
    }

    @Get('portals/:portalId/call-types')
    @CabinetAccess('owner')
    @ApiOperation({
        summary: 'Типы звонков портала',
        description:
            'Итоговый реестр типов звонков (встроенные + общие + ваши ' +
            'клиентские из документа call-type-registry).',
    })
    @ApiParam(PORTAL_PARAM)
    @ApiOkResponse({
        type: AiSettingsCallTypesResponseDto,
        description: 'Типы звонков и источник реестра.',
    })
    async callTypes(
        @CabinetCtx() ctx: CabinetContext,
    ): Promise<AiSettingsCallTypesResponseDto> {
        const registry = await this.aiSettings.getCallTypes(ctx);
        // Клиенту — плоский вид без числовых приоров (управление ими — в админке).
        return {
            source: registry.source,
            types: registry.codes.map(code => ({
                code,
                title: registry.types[code].title,
                focus: registry.types[code].focus,
                knowledgeKind: registry.types[code].knowledgeKind,
            })),
        };
    }
}
