import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsInt, IsOptional, Min } from 'class-validator';

/**
 * Что прозвон делает с клиентом. Состояние берётся из ВОРОНКИ, а не из
 * запроса: владелец запускает прозвон сотнями и помнить, кого уже
 * отправляли, не должен.
 */
export const POZVON_ACTIONS = ['send', 'restart', 'skip'] as const;
export type PozvonActionCode = (typeof POZVON_ACTIONS)[number];

/** Режим прогона: только посчитать или ещё и записать. */
export const POZVON_RUN_MODES = ['preview', 'write'] as const;
export type PozvonRunMode = (typeof POZVON_RUN_MODES)[number];

/**
 * Запрос прозвона: один клиент или вся стадия прозвона разом.
 *
 * Без `companyId` и `dealId` — прогон ПО ВСЕЙ стадии прозвона портала
 * («перезапустить всех»). Это главный сценарий: на gsr в стадии прозвона
 * висит под полторы сотни сделок, и перезапускают их пачкой.
 */
export class PozvonQueryDto {
    @ApiPropertyOptional({
        description:
            'Компания клиента. Вместе с `dealId` не нужна — достаточно ' +
            'одного. Ни того, ни другого — прогон по всей стадии прозвона.',
        type: Number,
        example: 125786,
    })
    @IsOptional()
    @Transform(({ value }) => (value === '' ? undefined : Number(value)))
    @IsInt({ message: 'companyId — идентификатор компании (число)' })
    @Min(1, { message: 'companyId должен быть больше нуля' })
    companyId?: number;

    @ApiPropertyOptional({
        description:
            'Сделка клиента, если прозвон запускают из карточки сделки.',
        type: Number,
        example: 224707,
    })
    @IsOptional()
    @Transform(({ value }) => (value === '' ? undefined : Number(value)))
    @IsInt({ message: 'dealId — идентификатор сделки (число)' })
    @Min(1, { message: 'dealId должен быть больше нуля' })
    dealId?: number;

    @ApiPropertyOptional({
        description:
            'Что делать: `preview` — только посчитать и показать, что ' +
            'произойдёт, ничего не записывая; `write` — выполнить. По ' +
            'умолчанию `write`: робота портала не заставляют слать два ' +
            'запроса. Для пачки в сотни сделок `preview` стоит прогнать ' +
            'руками перед первым боевым запуском.',
        enum: POZVON_RUN_MODES,
        example: 'write',
    })
    @IsOptional()
    @IsIn(POZVON_RUN_MODES, {
        message: 'mode: допустимы preview и write',
    })
    mode?: PozvonRunMode;
}

/** Строка разбора одного клиента в ответе и в журнале прогона. */
export class PozvonPlanRowDto {
    @ApiProperty({
        description: 'Компания клиента; 0 — клиент без компании.',
        type: Number,
        example: 125786,
    })
    companyId!: number;

    @ApiProperty({
        description:
            'Основная сделка, которую прозвон ведёт в стадию прозвона; ' +
            '0 — открытой основной нет, будет создана новая.',
        type: Number,
        example: 224707,
    })
    baseDealId!: number;

    @ApiProperty({
        description:
            'Что с клиентом делаем: `send` — отправить в прозвон, ' +
            '`restart` — перезапустить робота, `skip` — не трогать ' +
            '(стадия в исключениях).',
        enum: POZVON_ACTIONS,
        example: 'restart',
    })
    action!: PozvonActionCode;

    @ApiProperty({
        description:
            'Лишние открытые основные сделки клиента — они уйдут в «Дубль», ' +
            'чтобы у клиента осталась одна.',
        type: [Number],
        example: [],
    })
    extraDealIds!: number[];

    @ApiProperty({
        description: 'Пояснение к строке на русском: что и почему сделано.',
        type: String,
        example: 'перезапуск робота: Дозвон → Прозвон',
    })
    note!: string;
}

/** Ответ ручки прозвона: принято в очередь либо разбор без записи. */
export class PozvonResponseDto {
    @ApiProperty({
        description: 'Портал, на котором идёт прозвон.',
        type: String,
        example: 'gsr.bitrix24.ru',
    })
    domain!: string;

    @ApiProperty({
        description:
            'Режим прогона: `preview` — только разбор, ничего не записано; ' +
            '`write` — работа поставлена в очередь.',
        enum: POZVON_RUN_MODES,
        example: 'write',
    })
    mode!: PozvonRunMode;

    @ApiProperty({
        description:
            'Сколько клиентов попало в прогон (после исключения стадий).',
        type: Number,
        example: 138,
    })
    total!: number;

    @ApiProperty({
        description: 'Сколько из них отправляется в прозвон впервые.',
        type: Number,
        example: 0,
    })
    toSend!: number;

    @ApiProperty({
        description: 'Сколько перезапускается (уже в стадии прозвона).',
        type: Number,
        example: 138,
    })
    toRestart!: number;

    @ApiProperty({
        description: 'Сколько пропущено: стадия клиента в исключениях.',
        type: Number,
        example: 3,
    })
    skipped!: number;

    @ApiProperty({
        description:
            'Разбор по клиентам. В режиме `write` — первые строки для ' +
            'проверки; полный журнал пишется в лог прогона.',
        type: [PozvonPlanRowDto],
    })
    rows!: PozvonPlanRowDto[];

    @ApiProperty({
        description:
            'Пояснение на русском, если прогон ничего не сделал: прозвон ' +
            'на портале выключен (не заданы стадии) или клиентов нет.',
        type: String,
        nullable: true,
        example: null,
    })
    warning!: string | null;
}
