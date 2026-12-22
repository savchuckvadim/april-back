import { ApiProperty } from '@nestjs/swagger';
import type {
    AprilConnectHealthProbe,
    AprilConnectHealthReport,
    AprilConnectReadyCheck,
    AprilConnectReadyProbe,
} from '@lib/april-connect';

/** Одна проверка /api/ready сервера оплат (config, db, yookassa…). */
export class AprilConnectReadyCheckDto implements AprilConnectReadyCheck {
    @ApiProperty({
        description: 'Имя проверки, как его прислал сервер оплат.',
        type: String,
        example: 'yookassa',
    })
    name: string;

    @ApiProperty({
        description: 'Проверка прошла.',
        type: Boolean,
        example: false,
    })
    ok: boolean;

    @ApiProperty({
        description:
            'Пояснение сервера (detail/error/message), не длиннее 200 знаков.',
        type: String,
        nullable: true,
        example: 'GET /v3/me: timeout 3s',
    })
    detail: string | null;

    constructor(check: AprilConnectReadyCheck) {
        this.name = check.name;
        this.ok = check.ok;
        this.detail = check.detail;
    }
}

/** Итог /api/health: сервер жив и принял ключ. */
export class AprilConnectHealthProbeDto implements AprilConnectHealthProbe {
    @ApiProperty({
        description: 'Сервер ответил 2xx.',
        type: Boolean,
        example: true,
    })
    ok: boolean;

    @ApiProperty({
        description:
            'HTTP-код ответа; null — ответа не было (сеть, таймаут) или запрос не делался.',
        type: Number,
        nullable: true,
        example: 200,
    })
    httpStatus: number | null;

    @ApiProperty({
        description: 'Версия сервера оплат из ответа.',
        type: String,
        nullable: true,
        example: '2.4.1',
    })
    version: string | null;

    @ApiProperty({
        description: 'Время сервера из ответа, как прислал сервер.',
        type: String,
        nullable: true,
        example: '2026-12-22T06:00:00Z',
    })
    serverTime: string | null;

    @ApiProperty({
        description: 'Что не так — по-русски; null, если ok.',
        type: String,
        nullable: true,
        example: null,
    })
    error: string | null;

    @ApiProperty({
        description: 'Сколько шёл опрос вместе с повторами, мс.',
        type: Number,
        example: 120,
    })
    durationMs: number;

    constructor(probe: AprilConnectHealthProbe) {
        this.ok = probe.ok;
        this.httpStatus = probe.httpStatus;
        this.version = probe.version;
        this.serverTime = probe.serverTime;
        this.error = probe.error;
        this.durationMs = probe.durationMs;
    }
}

/** Итог /api/ready: настройки магазина, БД и ЮKassa для домена. */
export class AprilConnectReadyProbeDto implements AprilConnectReadyProbe {
    @ApiProperty({
        description: 'Сервер ответил 2xx: все его проверки прошли.',
        type: Boolean,
        example: false,
    })
    ok: boolean;

    @ApiProperty({
        description:
            'HTTP-код ответа (503 — упала какая-то проверка); null — ответа не было или запрос не делался.',
        type: Number,
        nullable: true,
        example: 503,
    })
    httpStatus: number | null;

    @ApiProperty({
        description:
            'Проверки из ответа сервера; пусто — тело не разобрано или ответа не было.',
        type: () => [AprilConnectReadyCheckDto],
    })
    checks: AprilConnectReadyCheckDto[];

    @ApiProperty({
        description: 'Что не так — по-русски; null, если ok.',
        type: String,
        nullable: true,
        example: 'Сервер не готов (HTTP 503), не прошли проверки: yookassa',
    })
    error: string | null;

    @ApiProperty({
        description: 'Сколько шёл опрос вместе с повторами, мс.',
        type: Number,
        example: 3100,
    })
    durationMs: number;

    constructor(probe: AprilConnectReadyProbe) {
        this.ok = probe.ok;
        this.httpStatus = probe.httpStatus;
        this.checks = probe.checks.map(
            check => new AprilConnectReadyCheckDto(check),
        );
        this.error = probe.error;
        this.durationMs = probe.durationMs;
    }
}

/** Отчёт проверки сервера ссылок на оплату. Ключа в нём нет. */
export class AprilConnectHealthReportDto implements AprilConnectHealthReport {
    @ApiProperty({
        description: 'Когда начата проверка, ISO.',
        type: String,
        example: '2026-12-22T06:00:00.000Z',
    })
    checkedAt: string;

    @ApiProperty({
        description: 'Сколько шла проверка целиком, мс.',
        type: Number,
        example: 3150,
    })
    durationMs: number;

    @ApiProperty({
        description:
            'Хост сервера оплат (без пути и ключа); null — адрес не прочитан.',
        type: String,
        nullable: true,
        example: 'april-garant.ru',
    })
    server: string | null;

    @ApiProperty({
        description:
            'Ключ задан. false — ссылки на оплату выключены, сервер не опрашивался.',
        type: Boolean,
        example: true,
    })
    configured: boolean;

    @ApiProperty({
        description: 'Всё в порядке: ключ задан, health и ready зелёные.',
        type: Boolean,
        example: false,
    })
    ok: boolean;

    @ApiProperty({
        description:
            'Почему сервер не опрашивался (ключ не задан, адрес отклонён, настройки не прочитаны); null — опрос был.',
        type: String,
        nullable: true,
        example: null,
    })
    error: string | null;

    @ApiProperty({
        description: 'Быстрая проверка /api/health: жив и принял ключ.',
        type: () => AprilConnectHealthProbeDto,
    })
    health: AprilConnectHealthProbeDto;

    @ApiProperty({
        description:
            'Глубокая проверка /api/ready: настройки магазина, БД, ЮKassa.',
        type: () => AprilConnectReadyProbeDto,
    })
    ready: AprilConnectReadyProbeDto;

    constructor(report: AprilConnectHealthReport) {
        this.checkedAt = report.checkedAt;
        this.durationMs = report.durationMs;
        this.server = report.server;
        this.configured = report.configured;
        this.ok = report.ok;
        this.error = report.error;
        this.health = new AprilConnectHealthProbeDto(report.health);
        this.ready = new AprilConnectReadyProbeDto(report.ready);
    }
}
