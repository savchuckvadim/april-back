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
 * Запуск прозвона из сущности — то, что шлёт БП на компании или сделке.
 * Нужно что-то одно: компания или сделка. Перезапуск всех — другой ручкой
 * (`pozvon-restart-all`), чтобы запуск из БП без параметров случайно не
 * погнал по кругу всю стадию прозвона.
 */
export class PozvonEntityQueryDto {
    @ApiPropertyOptional({
        description:
            'Компания клиента (БП на компании). Вместе с `dealId` не нужна — ' +
            'достаточно одного; ни того, ни другого — ошибка 400.',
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
            'Сделка клиента (БП на сделке). Решение принимается по всем ' +
            'открытым основным её компании; сделка без компании берётся, ' +
            'только если она открыта и стоит в «ОП Основная».',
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
            'Что делать: `preview` — разобрать клиента и показать, что ' +
            'произойдёт, ничего не записывая; `write` — поставить запуск в ' +
            'очередь. По умолчанию `write`: БП шлёт один запрос.',
        enum: POZVON_RUN_MODES,
        example: 'write',
    })
    @IsOptional()
    @IsIn(POZVON_RUN_MODES, {
        message: 'mode: допустимы preview и write',
    })
    mode?: PozvonRunMode;
}

/** «Перезапустить всех»: вся стадия прозвона и «Дозвон» портала. */
export class PozvonRestartAllQueryDto {
    @ApiPropertyOptional({
        description:
            'Что делать: `preview` — разобрать всю пачку и показать, что ' +
            'произойдёт, ничего не записывая (на тысячах сделок ответ может ' +
            'идти минуты); `write` — поставить пачку в очередь. По умолчанию ' +
            '`write`. Перед первым боевым запуском прогоните `preview` руками.',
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

/** Разбор прозвона: кого отправим, перезапустим, пропустим. */
export class PozvonPlanDto {
    @ApiProperty({
        description: 'Портал, на котором идёт прозвон.',
        type: String,
        example: 'gsr.bitrix24.ru',
    })
    domain!: string;

    @ApiProperty({
        description:
            'Режим прогона: `preview` — только разбор, ничего не записано; ' +
            '`write` — разбор боевого прогона.',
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

/**
 * Ответ ручек прозвона. `write` — факт приёма: запуск лёг в окно тишины
 * (из сущности) или пачка встала в очередь (перезапустить всех); итог — в
 * журнале `[pozvon]`. `preview` — разбор сразу, без записи.
 */
export class PozvonLaunchResponseDto {
    @ApiProperty({
        description:
            'Принят ли запуск. false — отклонён: «перезапустить всех» уже ' +
            'идёт по порталу; пояснение в `message`.',
        type: Boolean,
        example: true,
    })
    accepted!: boolean;

    @ApiProperty({
        description: 'Портал, на котором идёт прозвон.',
        type: String,
        example: 'gsr.bitrix24.ru',
    })
    domain!: string;

    @ApiProperty({
        description: 'Режим: `preview` — только разбор; `write` — запуск.',
        enum: POZVON_RUN_MODES,
        example: 'write',
    })
    mode!: PozvonRunMode;

    @ApiProperty({
        description: 'Пояснение на русском: что принято и где смотреть итог.',
        type: String,
        example: 'Запуск прозвона принят и поставлен в очередь портала.',
    })
    message!: string;

    @ApiProperty({
        description:
            'Номер запуска — по нему запуск ищется в журнале `[pozvon]` ' +
            'от приёма до записи. null — в режиме `preview` и при отказе.',
        type: String,
        nullable: true,
        example: '6f1c2a9e-3b7d-4a51-9a0e-1c2d3e4f5a6b',
    })
    launchId!: string | null;

    @ApiProperty({
        description: 'Разбор — только в режиме `preview`; иначе null.',
        type: PozvonPlanDto,
        nullable: true,
    })
    plan!: PozvonPlanDto | null;
}
