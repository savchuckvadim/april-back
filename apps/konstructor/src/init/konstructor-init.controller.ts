import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiOperation, ApiResponse, ApiTags } from '@nestjs/swagger';
import { PortalSessionProtected } from '@lib/auth';
import {
    KonstructorInitDataResponseDto,
    KonstructorInitVersionDto,
} from './dto/response-init-data.dto';
import { GetInitDataDto } from './dto/request-init-data.dto';
import { InitCatalogCacheService } from './services/init-catalog-cache.service';

/**
 * Каталог конструктора с ценами. Отдаётся только сессии того портала, чей
 * домен в теле: фрейм получает токен через POST auth/portal-session. Режим —
 * PORTAL_SESSION_GUARD_MODE (report — только лог, enforce — 401/403).
 * Публичная ссылка берёт каталог своей ручкой по токену ссылки.
 *
 * Каталог отдаётся из кэша (InitCatalogCacheService) вместе с версией;
 * POST init/version — та же версия без каталога, для проверки копии фронта.
 */
@ApiTags('Konstructor')
@Controller('konstructor/init')
export class KonstructorInitController {
    constructor(private readonly catalog: InitCatalogCacheService) {}

    @Post('data')
    @PortalSessionProtected()
    @ApiOperation({
        summary: 'Инициализационные данные для констркутора',
        description:
            'Нужен Bearer сессии портала (POST auth/portal-session), домен ' +
            'сессии должен совпадать с domain тела. Каталог отдаётся из ' +
            'кэша сразу; устаревшая запись пересобирается в фоне, поэтому ' +
            '`version` ответа может отставать от POST konstructor/init/version.',
    })
    @ApiResponse({
        status: 200,
        description: 'Инициализационные данные для констркутора',
        type: KonstructorInitDataResponseDto,
    })
    async init(
        @Body() body: GetInitDataDto,
    ): Promise<KonstructorInitDataResponseDto> {
        return await this.catalog.data(body.domain);
    }

    @Post('version')
    @HttpCode(200)
    @PortalSessionProtected()
    @ApiOperation({
        summary: 'Версия каталога конструктора',
        description:
            'Дешёвая проверка копии каталога на фронте: совпала с `version` ' +
            'сохранённого ответа POST konstructor/init/data — каталог не ' +
            'менялся, скачивать заново не нужно. Не совпала или null — ' +
            'запросить init/data. Сессия та же, что у init/data.',
    })
    // domain тела читает guard сессии портала; сама версия общая для всех порталов
    @ApiBody({ type: GetInitDataDto })
    @ApiResponse({
        status: 200,
        description: 'Текущая версия каталога',
        type: KonstructorInitVersionDto,
    })
    async version(): Promise<KonstructorInitVersionDto> {
        return { version: await this.catalog.version() };
    }
}
