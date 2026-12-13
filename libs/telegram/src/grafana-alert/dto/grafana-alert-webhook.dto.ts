import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsArray,
    IsIn,
    IsObject,
    IsOptional,
    IsString,
    ValidateNested,
} from 'class-validator';
import {
    GRAFANA_ALERT_STATUSES,
    GrafanaAlertStatus,
} from '../grafana-alert.const';

/** Одна тревога из пачки вебхука Grafana. */
export class GrafanaAlertItemDto {
    @ApiProperty({
        description: 'Состояние тревоги: сработала или прошла.',
        enum: GRAFANA_ALERT_STATUSES,
        example: 'firing',
    })
    @IsIn(GRAFANA_ALERT_STATUSES)
    status: GrafanaAlertStatus;

    @ApiProperty({
        description: 'Метки тревоги: имя правила, портал и т. п.',
        type: Object,
        example: {
            alertname: 'Битрикс отвечает ошибками',
            domain: 'garantservisvoronezh.bitrix24.ru',
        },
    })
    @IsObject()
    labels: Record<string, string>;

    @ApiPropertyOptional({
        description:
            'Пояснения тревоги: краткое (summary) и подробное (description).',
        type: Object,
        example: {
            summary:
                'garantservisvoronezh.bitrix24.ru: Битрикс отвечает ошибками',
        },
    })
    @IsOptional()
    @IsObject()
    annotations?: Record<string, string>;

    @ApiPropertyOptional({
        description: 'Время начала тревоги в ISO 8601.',
        type: String,
        example: '2026-12-08T08:10:00Z',
    })
    @IsOptional()
    @IsString()
    startsAt?: string;

    @ApiPropertyOptional({
        description:
            'Время окончания тревоги в ISO 8601. У прошедшей — когда прошла (по нему считается длительность), у сработавшей Grafana шлёт 0001-01-01T00:00:00Z.',
        type: String,
        example: '2026-12-08T08:12:30Z',
    })
    @IsOptional()
    @IsString()
    endsAt?: string;
}

/**
 * Тело вебхука Grafana Alerting (контакт типа webhook). Здесь описаны только
 * поля, которые нужны для сообщения; остальные срезает глобальный ValidationPipe.
 */
export class GrafanaAlertWebhookDto {
    @ApiProperty({
        description:
            'Общее состояние пачки: есть сработавшие тревоги или все прошли.',
        enum: GRAFANA_ALERT_STATUSES,
        example: 'firing',
    })
    @IsIn(GRAFANA_ALERT_STATUSES)
    status: GrafanaAlertStatus;

    @ApiPropertyOptional({
        description: 'Заголовок пачки, который собрала Grafana.',
        type: String,
        example: '[FIRING:1] Битрикс отвечает ошибками',
    })
    @IsOptional()
    @IsString()
    title?: string;

    @ApiProperty({
        description: 'Тревоги пачки.',
        type: [GrafanaAlertItemDto],
    })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => GrafanaAlertItemDto)
    alerts: GrafanaAlertItemDto[];
}
