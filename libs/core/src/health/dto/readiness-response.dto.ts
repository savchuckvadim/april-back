import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { ReadinessMode } from '../readiness/readiness.types';

const READINESS_MODE_VALUES = Object.values(ReadinessMode);
const READINESS_REASON_VALUES = [
    'timeout',
    'error',
    'not_primary',
    'no_majority',
    'unreachable_members',
    'unexpected_reply',
] as const;

/** Результат одной проверки готовности. */
export class ReadinessCheckDto {
    @ApiProperty({
        description:
            'Итог проверки: true — прошла, false — провалена, null — в этом приложении нет базы или Redis, проверка пропущена.',
        type: Boolean,
        nullable: true,
        example: true,
    })
    ok: boolean | null;

    @ApiProperty({
        description: 'Сколько длилась проверка, мс.',
        type: Number,
        example: 3,
    })
    ms: number;

    @ApiPropertyOptional({
        description:
            'Код причины провала, без текстов ошибок и адресов: timeout, error, not_primary (Router привёл не на главный), no_majority (меньше двух ONLINE), unreachable_members (узел видит недоступных соседей), unexpected_reply.',
        enum: READINESS_REASON_VALUES,
        example: 'unreachable_members',
    })
    reason?: string;
}

/** Проверки готовности по отдельности. */
export class ReadinessChecksDto {
    @ApiProperty({
        description:
            'База: в режиме cluster — состав группы через MySQL Router.',
        type: ReadinessCheckDto,
    })
    db: ReadinessCheckDto;

    @ApiProperty({ description: 'Redis: PING.', type: ReadinessCheckDto })
    redis: ReadinessCheckDto;
}

/** Ответ GET /api/health/ready: готов ли узел обслуживать клиентов. */
export class ReadinessResponseDto {
    @ApiProperty({
        description:
            'Итог: true — узел готов (HTTP 200); false — нет (HTTP 503). Сторожа смотрят только на код ответа.',
        type: Boolean,
        example: true,
    })
    ok: boolean;

    @ApiProperty({
        description:
            'Режим проверки базы: single — одна база (SELECT 1), cluster — InnoDB Cluster через Router.',
        enum: READINESS_MODE_VALUES,
        example: 'single',
    })
    mode: string;

    @ApiProperty({
        description:
            'Узел выведен из работы файлом-флагом (выкладка, обслуживание) — отвечает 503, проверки не выполняются.',
        type: Boolean,
        example: false,
    })
    draining: boolean;

    @ApiProperty({
        description: 'Проверки по отдельности.',
        type: ReadinessChecksDto,
    })
    checks: ReadinessChecksDto;

    @ApiProperty({
        description: 'Когда выполнена проверка (результат кэшируется на 2 с).',
        type: String,
        format: 'date-time',
        example: '2026-12-12T20:00:00.000Z',
    })
    checkedAt: string;
}
