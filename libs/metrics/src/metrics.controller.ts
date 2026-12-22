import {
    Controller,
    Get,
    Logger,
    NotFoundException,
    Req,
    Res,
} from '@nestjs/common';
import { PrometheusController } from '@willsoto/nestjs-prometheus';
import { Request, Response } from 'express';
import { Public } from '@lib/auth';
import {
    DENY_KINDS,
    formatMetricsDenyReason,
    getMetricsDenyReason,
    type MetricsDenyReason,
} from './metrics-access';

/** Не чаще раза в минуту на адрес пишем отказ в журнал. */
const DENY_LOG_INTERVAL_MS = 60_000;
const MAX_TRACKED_ADDRESSES = 500;
const UNKNOWN_ADDRESS = 'unknown';

/**
 * Эндпоинт метрик (GET /api/metrics, text-формат Prometheus).
 *
 * Свой контроллер (а не дефолтный из @willsoto) ради @Public():
 * в приложениях с включённой авторизацией (@lib/auth, AUTH_ENABLED=true)
 * глобальный JwtAuthGuard иначе закрыл бы эндпоинт и Prometheus получал бы 401.
 *
 * Метрики видны только внутренним запросам (см. metrics-access.ts): адрес
 * сокета частный, заголовков прокси нет, Host — одна метка (имя сервиса).
 * Остальным отвечаем 404 с тем же телом, что у несуществующей ручки.
 */
@Controller()
export class MetricsController extends PrometheusController {
    private readonly logger = new Logger(MetricsController.name);
    private readonly lastDenyLog = new Map<string, number>();

    @Public()
    @Get()
    async index(
        @Res({ passthrough: true }) response: Response,
        @Req() request?: Request,
    ): Promise<string> {
        const address = request?.socket?.remoteAddress;
        const reason: MetricsDenyReason | null = request
            ? getMetricsDenyReason(address, request.headers)
            : { kind: DENY_KINDS.noRequest, detail: '' };
        if (!request || reason !== null) {
            this.logDenied(
                address,
                reason ?? { kind: DENY_KINDS.noRequest, detail: '' },
            );
            // Тот же текст, что Nest отдаёт для несуществующего маршрута.
            throw new NotFoundException(
                `Cannot ${request?.method ?? 'GET'} ${request?.url ?? ''}`,
            );
        }
        return super.index(response);
    }

    private logDenied(
        address: string | undefined,
        reason: MetricsDenyReason,
    ): void {
        const addr = address ?? UNKNOWN_ADDRESS;
        // В ключе тип причины, а не Host: его присылает клиент, иначе лимит обойти.
        const key = `${addr}|${reason.kind}`;
        const now = Date.now();
        const last = this.lastDenyLog.get(key);
        if (last !== undefined && now - last < DENY_LOG_INTERVAL_MS) return;
        if (this.lastDenyLog.size >= MAX_TRACKED_ADDRESSES) {
            this.lastDenyLog.clear();
        }
        this.lastDenyLog.set(key, now);
        this.logger.warn(
            `Отказ в чтении метрик: адрес ${addr}, причина: ${formatMetricsDenyReason(reason)}`,
        );
    }
}
