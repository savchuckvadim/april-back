import { Injectable } from '@nestjs/common';
import { AuthTokenService, Role } from '@lib/auth';
import { BoundedLabel, LABEL_OTHER } from '../labels/bounded-label';
import { capPortalCombination, PortalLabel } from '../labels/portal-label';
import {
    getOrCreateCounter,
    getOrCreateHistogram,
    quietly,
} from '../registry/metric-registry.util';
import type { FirstLoadReportDto } from './dto/first-load-report.dto';
import {
    FIRST_LOAD_ADDRESS_PER_MINUTE,
    FIRST_LOAD_BUCKETS,
    FIRST_LOAD_COMBINATIONS_MAX,
    FIRST_LOAD_METRIC,
    FIRST_LOAD_NONE,
    FIRST_LOAD_PORTAL_PER_MINUTE,
    FIRST_LOAD_RATE_KEYS_MAX,
    FIRST_LOAD_REJECT,
    FIRST_LOAD_RESULT,
} from './first-load.const';
import { readFirstLoadReport } from './lib/first-load-report.reader';
import { MinuteRateLimiter } from './lib/minute-rate-limiter';

/** Запрос с замером: тело как пришло, заголовок сессии, адрес клиента. */
export interface FirstLoadRequest {
    body: unknown;
    authorization: string | undefined;
    address: string;
}

const BEARER_PATTERN = /^Bearer (\S+)$/i;

/**
 * Замеры первой загрузки с фронтов → метрики. Портал — только из
 * проверенного токена сессии: тело прислать может кто угодно, и чужой домен
 * из него испортил бы график клиента. Нет токена или он негодный —
 * `unknown`. Наружу ничего не бросает и ничего не пишет в журнал.
 */
@Injectable()
export class FirstLoadMetricsService {
    private readonly portals = new PortalLabel();
    private readonly combinations = new BoundedLabel(
        FIRST_LOAD_COMBINATIONS_MAX,
    );
    private readonly perPortal = new MinuteRateLimiter(
        FIRST_LOAD_PORTAL_PER_MINUTE,
        FIRST_LOAD_RATE_KEYS_MAX,
    );
    private readonly perAddress = new MinuteRateLimiter(
        FIRST_LOAD_ADDRESS_PER_MINUTE,
        FIRST_LOAD_RATE_KEYS_MAX,
    );

    private readonly seconds = getOrCreateHistogram({
        name: FIRST_LOAD_METRIC.seconds,
        help: 'От открытия приложения до первых цифр на экране, секунды',
        labelNames: ['front', 'page', 'domain', 'tab'],
        buckets: FIRST_LOAD_BUCKETS,
    });
    private readonly stageSeconds = getOrCreateHistogram({
        name: FIRST_LOAD_METRIC.stageSeconds,
        help: 'От открытия приложения до конца стадии загрузки, секунды',
        labelNames: ['front', 'stage', 'tab'],
        buckets: FIRST_LOAD_BUCKETS,
    });
    private readonly total = getOrCreateCounter({
        name: FIRST_LOAD_METRIC.total,
        help: 'Открытия приложения: чем кончились и как пришли цифры',
        labelNames: ['front', 'page', 'result', 'delivery', 'source', 'tab'],
    });
    private readonly rejected = getOrCreateCounter({
        name: FIRST_LOAD_METRIC.rejected,
        help: 'Замеры первой загрузки, которые не записаны',
        labelNames: ['reason'],
    });

    constructor(private readonly tokens: AuthTokenService) {}

    accept({ body, authorization, address }: FirstLoadRequest): void {
        quietly(() => {
            const domain = this.domainOf(authorization);
            const allowed = domain
                ? this.perPortal.tryConsume(domain)
                : this.perAddress.tryConsume(address);
            if (!allowed) return this.reject(FIRST_LOAD_REJECT.rateLimit);
            const report = readFirstLoadReport(body);
            if (!report) return this.reject(FIRST_LOAD_REJECT.unreadable);
            this.record(report, this.portals.admit(domain));
        });
    }

    private reject(reason: string): void {
        this.rejected.inc({ reason });
    }

    private record(report: FirstLoadReportDto, portal: string): void {
        const { front, page, result, seconds, stages, tab } = report;
        const shown = result === FIRST_LOAD_RESULT.shown;
        this.total.inc({
            front,
            page,
            result,
            delivery: shown ? report.delivery : FIRST_LOAD_NONE,
            source: shown ? report.source : FIRST_LOAD_NONE,
            tab,
        });
        // Чужое приложение видно по счётчику; гистограммы ему не положены.
        if (front === LABEL_OTHER) return;
        if (shown && seconds !== undefined) {
            const domain = capPortalCombination(
                this.combinations,
                portal,
                front,
                page,
            );
            this.seconds.observe({ front, page, domain, tab }, seconds);
        }
        for (const { stage, seconds: passed } of stages) {
            this.stageSeconds.observe({ front, stage, tab }, passed);
        }
    }

    /** Домен из токена сессии портала; null — портал не доказан. */
    private domainOf(authorization: string | undefined): string | null {
        const token = BEARER_PATTERN.exec(authorization ?? '')?.[1];
        if (!token) return null;
        try {
            const { role, domain } = this.tokens.verify(token);
            return role === Role.CLIENT && domain ? domain : null;
        } catch {
            return null;
        }
    }
}
