import { ApiProperty } from '@nestjs/swagger';
import {
    CALL_MISSING_OWNERS,
    type CallMissingCall,
    type CallMissingOwner,
    type CallReconciliation,
    type CallReconciliationCounts,
} from '@lib/call-lib/call-report/call-catch-up';

/** Счётчики сверки: сколько звонков в каком состоянии у нас. */
export class CallReconciliationCountsDto implements CallReconciliationCounts {
    @ApiProperty({
        description: 'Звонков в телефонии портала у выбранных сотрудников.',
        example: 551,
        type: Number,
    })
    telephony: number;

    @ApiProperty({
        description: 'Из них распознано: расшифровка готова.',
        example: 356,
        type: Number,
    })
    transcribed: number;

    @ApiProperty({
        description:
            'Из распознанных разобрано: у звонка есть действующий разбор.',
        example: 317,
        type: Number,
    })
    analyzed: number;

    @ApiProperty({
        description:
            'Из распознанных признано «не разговором о продаже» (разбор по ним не делается).',
        example: 39,
        type: Number,
    })
    notSalesTalk: number;

    @ApiProperty({
        description: 'Ждёт: звонок стоит в очереди на распознавание.',
        example: 0,
        type: Number,
    })
    queued: number;

    @ApiProperty({
        description: 'Ждёт: звонок распознаётся прямо сейчас.',
        example: 0,
        type: Number,
    })
    processing: number;

    @ApiProperty({
        description:
            'Ждёт: расшифровка упала с ошибкой, звонок снова возьмёт сканер, пока он в окне.',
        example: 0,
        type: Number,
    })
    error: number;

    @ApiProperty({
        description: 'У нас нет никакой строки по этому звонку.',
        example: 195,
        type: Number,
    })
    missing: number;
}

/** Те же счётчики по группам длительности звонка. */
export class CallReconciliationByDurationDto {
    @ApiProperty({
        description: 'Звонки короче 3 минут.',
        type: CallReconciliationCountsDto,
    })
    upTo3Min: CallReconciliationCountsDto;

    @ApiProperty({
        description: 'Звонки от 3 до 10 минут.',
        type: CallReconciliationCountsDto,
    })
    from3to10Min: CallReconciliationCountsDto;

    @ApiProperty({
        description: 'Звонки от 10 до 25 минут.',
        type: CallReconciliationCountsDto,
    })
    from10to25Min: CallReconciliationCountsDto;

    @ApiProperty({
        description: 'Звонки от 25 минут и дольше.',
        type: CallReconciliationCountsDto,
    })
    from25Min: CallReconciliationCountsDto;
}

/** Звонок телефонии, которого у нас нет. */
export class CallMissingCallDto implements CallMissingCall {
    @ApiProperty({
        description: 'Начало звонка, ISO; null — телефония не сообщила.',
        example: '2026-11-25T08:47:00+03:00',
        type: String,
        nullable: true,
    })
    startedAt: string | null;

    @ApiProperty({
        description: 'Длительность звонка, секунд.',
        example: 800,
        type: Number,
    })
    durationSec: number;

    @ApiProperty({
        description: 'Сотрудник (номер в Битриксе); null — не сообщён.',
        example: 323,
        type: Number,
        nullable: true,
    })
    userId: number | null;

    @ApiProperty({
        description:
            'К чему привязано дело звонка: сделка, лид, контакт, компания, смарт-процесс, нет дела (none) или не определено (unknown — дело не запрашивалось).',
        enum: CALL_MISSING_OWNERS,
        example: 'contact',
    })
    owner: CallMissingOwner;

    @ApiProperty({
        description: 'Почему звонка у нас нет, словами.',
        example:
            'Дело не у сделки и не у лида, а настройка «брать все звонки сотрудников» выключена.',
        type: String,
    })
    reason: string;
}

/** Сверка с телефонией: только чтение, ничего не ставится в очередь и не пишется. */
export class CallReconciliationDto implements CallReconciliation {
    @ApiProperty({
        description: 'Счётчики по всем звонкам периода.',
        type: CallReconciliationCountsDto,
    })
    total: CallReconciliationCountsDto;

    @ApiProperty({
        description: 'Те же счётчики по длительности звонка.',
        type: CallReconciliationByDurationDto,
    })
    byDuration: CallReconciliationByDurationDto;

    @ApiProperty({
        description:
            'Сколько звонков без строки у нас всего (список ниже — не больше 200).',
        example: 195,
        type: Number,
    })
    missingTotal: number;

    @ApiProperty({
        description:
            'Звонки, которых у нас нет: дата и время, длительность, сотрудник, к чему привязано дело, причина. Старые первыми, не больше 200.',
        type: [CallMissingCallDto],
    })
    missingCalls: CallMissingCallDto[];
}
