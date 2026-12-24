import { Controller, Get, HttpStatus, Res } from '@nestjs/common';
import {
    ApiOkResponse,
    ApiOperation,
    ApiServiceUnavailableResponse,
    ApiTags,
} from '@nestjs/swagger';
import type { Response } from 'express';
import { currentAppRole } from '../bootstrap/app-role';
import { HealthResponseDto } from './dto/health-response.dto';
import { ReadinessResponseDto } from './dto/readiness-response.dto';
import { ReadinessService } from './readiness/readiness.service';

/**
 * Общий health-контроллер для всех приложений монорепо.
 * С глобальным префиксом 'api' доступен по GET /api/health (живость, для Docker)
 * и GET /api/health/ready (готовность, для DNS-сторожей). Оба пути открыты без
 * авторизации: префикс /api/health — в publicPaths модуля auth.
 */
@ApiTags('Health')
@Controller('health')
export class HealthController {
    constructor(private readonly readiness: ReadinessService) {}

    @Get()
    @ApiOperation({
        summary: 'Проверка живости приложения',
        description:
            'Отвечает «ok», пока процесс жив; это проверяет docker healthcheck. ' +
            'Поле role показывает, рабочий это прод («active»), тёплый резерв ' +
            '(«standby» — кроны и воркеры очередей остановлены) или репетиция ' +
            '(«rehearsal» — кроны остановлены, очереди работают). ' +
            'Базу и Redis НЕ проверяет: иначе короткий сбой базы перезапустил бы все контейнеры.',
    })
    @ApiOkResponse({
        type: HealthResponseDto,
        description: 'Приложение живо; в ответе его роль.',
    })
    healthCheck(): HealthResponseDto {
        return { status: 'ok', role: currentAppRole() };
    }

    @Get('ready')
    @ApiOperation({
        summary: 'Готовность узла обслуживать клиентов',
        description:
            'Проверяет базу и Redis (режим — переменная HEALTH_READY_MODE: single или cluster) ' +
            'и флаг «вывод из работы» (файл HEALTH_DRAIN_FILE). По этой ручке DNS-сторожа решают, ' +
            'оставлять ли узел в DNS. Битрикс, Telegram и AI не проверяются. ' +
            'Результат кэшируется на 2 с, каждая проверка ограничена 2 с.',
    })
    @ApiOkResponse({ type: ReadinessResponseDto, description: 'Узел готов.' })
    @ApiServiceUnavailableResponse({
        type: ReadinessResponseDto,
        description: 'Узел не готов или выведен из работы; причины — в checks.',
    })
    async ready(
        @Res({ passthrough: true }) res: Response,
    ): Promise<ReadinessResponseDto> {
        const result = await this.readiness.check();
        res.status(result.ok ? HttpStatus.OK : HttpStatus.SERVICE_UNAVAILABLE);
        return result;
    }
}
