import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsBoolean,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    Matches,
    Max,
    MaxLength,
    Min,
} from 'class-validator';
import {
    CALL_CATCH_UP_MAX_CALLS,
    CALL_CATCH_UP_MODES,
    CallDurationBreakdownDto,
    type CallCatchUpMode,
    type CallCatchUpResult,
    type CallCatchUpState,
} from '@lib/call-lib/call-report/call-catch-up';
import { CallOperationStateBaseDto } from './call-operation.dto';
import { CallReconciliationDto } from './call-reconciliation.dto';

/** Календарная дата периода — ГГГГ-ММ-ДД. */
const DATE_PATTERN = /^\d{4}-\d{2}-\d{2}$/;

/** Запуск догона звонков портала за период. */
export class CallCatchUpStartDto {
    @ApiProperty({
        description: 'Домен портала, чьи звонки догоняются.',
        example: 'gsr.bitrix24.ru',
        type: String,
        maxLength: 255,
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(255)
    domain: string;

    @ApiProperty({
        description:
            'Первый день периода (включительно), по Москве, ГГГГ-ММ-ДД. Не ' +
            'раньше, чем за 62 суток до сегодняшнего дня.',
        example: '2026-11-02',
        type: String,
        pattern: DATE_PATTERN.source,
    })
    @IsString()
    @Matches(DATE_PATTERN, { message: 'Дата — в виде ГГГГ-ММ-ДД.' })
    dateFrom: string;

    @ApiProperty({
        description:
            'Последний день периода (включительно), по Москве, ГГГГ-ММ-ДД. Не ' +
            'позже сегодняшнего дня.',
        example: '2026-11-27',
        type: String,
        pattern: DATE_PATTERN.source,
    })
    @IsString()
    @Matches(DATE_PATTERN, { message: 'Дата — в виде ГГГГ-ММ-ДД.' })
    dateTo: string;

    @ApiProperty({
        description:
            'Режим: count — только подсчёт (ничего не ставится в очередь и не ' +
            'пишется), run — поставить звонки на распознавание и разбор.',
        enum: CALL_CATCH_UP_MODES,
        example: 'count',
    })
    @IsIn(CALL_CATCH_UP_MODES as unknown as string[])
    mode: CallCatchUpMode;

    @ApiPropertyOptional({
        description:
            'Только для запуска (run), обязательно: сколько звонков поставить, ' +
            'не больше. Берутся самые старые; повторный запуск продолжает с ' +
            'того, что ещё не взято.',
        example: 130,
        type: Number,
        minimum: CALL_CATCH_UP_MAX_CALLS.min,
        maximum: CALL_CATCH_UP_MAX_CALLS.max,
    })
    @IsOptional()
    @IsInt()
    @Min(CALL_CATCH_UP_MAX_CALLS.min)
    @Max(CALL_CATCH_UP_MAX_CALLS.max)
    maxCalls?: number;

    @ApiPropertyOptional({
        description:
            'Только для запуска: создавать ли карточки «AI-анализ звонков» и ' +
            'записи в таймлайне сделок. По умолчанию нет: разбор пишется в ' +
            'базу и виден в интерфейсе звонка, без ссылки на карточку. Если ' +
            'на портале карточки выключены в настройках AI, они не создаются ' +
            'в любом случае.',
        example: false,
        type: Boolean,
        default: false,
    })
    @IsOptional()
    @IsBoolean()
    createSmartItem?: boolean;
}

/** Итог догона: счётчики отбора и раскладка «возьмётся» по длительности. */
export class CallCatchUpResultDto implements CallCatchUpResult {
    @ApiProperty({
        description: 'Режим, в котором шёл догон.',
        enum: CALL_CATCH_UP_MODES,
        example: 'count',
    })
    mode: CallCatchUpMode;

    @ApiProperty({
        description: 'Первый день периода, ГГГГ-ММ-ДД.',
        example: '2026-11-02',
        type: String,
    })
    dateFrom: string;

    @ApiProperty({
        description: 'Последний день периода, ГГГГ-ММ-ДД.',
        example: '2026-11-27',
        type: String,
    })
    dateTo: string;

    @ApiProperty({
        description:
            'Сколько звонков телефонии нашлось за период по правилам портала ' +
            '(минимальная длительность, сотрудники, отдел продаж).',
        example: 551,
        type: Number,
    })
    found: number;

    @ApiProperty({
        description:
            'Сколько из них уже обработано или занято: в очереди, в работе, ' +
            'разобрано, остановлено заглушкой портала.',
        example: 356,
        type: Number,
    })
    alreadyProcessed: number;

    @ApiProperty({
        description:
            'Сколько звонков возьмётся в разбор (подсчёт) или взято (запуск).',
        example: 133,
        type: Number,
    })
    willTake: number;

    @ApiProperty({
        description:
            'Сколько из взятых — звонки, чьё дело не у сделки и не у лида ' +
            '(контакт, компания, смарт-процесс). Берутся при включённой ' +
            'настройке «брать все звонки сотрудников отдела продаж».',
        example: 120,
        type: Number,
    })
    takenByClientCard: number;

    @ApiProperty({
        description:
            'Из таких звонков — у скольких нашлась открытая сделка в «ОП ' +
            'Основная» для контекста: разбор привязан к ней. У остальных ' +
            'разбор привязан к компании или контакту и остаётся только в базе.',
        example: 95,
        type: Number,
    })
    resolvedDeal: number;

    @ApiProperty({
        description:
            'Звонок не из сделки и не из лида пропущен, потому что настройка ' +
            '«брать все звонки сотрудников отдела продаж» выключена. При ' +
            'включённой настройке всегда 0.',
        example: 40,
        type: Number,
    })
    skippedNonDeal: number;

    @ApiProperty({
        description: 'У дела звонка нет записи разговора.',
        example: 3,
        type: Number,
    })
    skippedNoAudio: number;

    @ApiProperty({
        description:
            'Звонок закончился слишком недавно: портал ещё не обработал запись.',
        example: 0,
        type: Number,
    })
    skippedTooFresh: number;

    @ApiProperty({
        description:
            'Звонок не из отдела продаж или вне списка сотрудников портала.',
        example: 0,
        type: Number,
    })
    skippedNotSales: number;

    @ApiProperty({
        description:
            'Сколько звонков поставлено в очередь (запуск); в подсчёте всегда 0.',
        example: 0,
        type: Number,
    })
    enqueued: number;

    @ApiProperty({
        description:
            '«Возьмётся» по длительности: до 3 минут, от 3 до 10, от 10 до 25, ' +
            'от 25 минут.',
        type: CallDurationBreakdownDto,
    })
    willTakeByDuration: CallDurationBreakdownDto;

    @ApiProperty({
        description:
            'Выборка телефонии неполная: часть звонков не увидена, сузьте период.',
        example: false,
        type: Boolean,
    })
    truncated: boolean;

    @ApiProperty({
        description:
            'Сверка с телефонией по звонкам выбранных сотрудников за период: ' +
            'сколько в телефонии, распознано, разобрано, признано «не ' +
            'разговором о продаже», ждёт, и список звонков, которых у нас нет. ' +
            'Только у подсчёта (count); у запуска — null.',
        type: CallReconciliationDto,
        nullable: true,
    })
    reconciliation: CallReconciliationDto | null;
}

/** Состояние догона — ответ на запуск и на опрос. */
export class CallCatchUpStateDto
    extends CallOperationStateBaseDto
    implements CallCatchUpState
{
    @ApiProperty({
        description: 'Итог догона; null — ещё не готово или отказ.',
        type: CallCatchUpResultDto,
        nullable: true,
    })
    result: CallCatchUpResultDto | null;
}
