import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

/**
 * Разговор из нескольких записей: связь оборвалась, менеджер перезвонил.
 * Секунды расшифровки и подсветок у такого разговора — на общей оси: каждая
 * следующая запись идёт сразу за предыдущей, паузы между звонками в ось не
 * входят. У обычного звонка этих полей в ответе нет.
 */

/** Место реплики или подсветки внутри записи разговора. */
export class CallPageRecordPlaceDto {
    @ApiPropertyOptional({
        description:
            'Номер записи разговора (с 1), в которой находится реплика или ' +
            'начало подсветки. Есть только у разговора из нескольких ' +
            'записей, у обычного звонка поля нет.',
        example: 2,
        type: Number,
        minimum: 1,
    })
    record?: number;

    @ApiPropertyOptional({
        description:
            'Секунда от начала ЭТОЙ записи (не разговора): с неё включать ' +
            'звук именно этой записи. Секунды `startSec` и `endSec` остаются ' +
            'на общей оси разговора. Есть только вместе с номером записи.',
        example: 37.5,
        type: Number,
        minimum: 0,
    })
    recordStartSec?: number;
}

/** Одна запись разговора. */
export class CallPageConversationRecordDto {
    @ApiProperty({
        description: 'Порядковый номер записи в разговоре, с 1.',
        example: 2,
        type: Number,
        minimum: 1,
    })
    order: number;

    @ApiProperty({
        description:
            'Когда началась эта запись (ISO 8601); null — время неизвестно.',
        example: '2026-11-12T09:48:00.000Z',
        type: String,
        nullable: true,
    })
    startedAt: string | null;

    @ApiProperty({
        description: 'Длительность этой записи, секунд.',
        example: 184.5,
        type: Number,
    })
    durationSec: number;

    @ApiProperty({
        description:
            'С какой секунды общей оси разговора начинается эта запись: ' +
            'секунда реплики на общей оси минус это число — секунда внутри записи.',
        example: 412,
        type: Number,
    })
    offsetSec: number;

    @ApiProperty({
        description:
            'Сколько секунд прошло между концом предыдущей записи и началом ' +
            'этой; у первой записи и при неизвестном времени — null.',
        example: 35,
        type: Number,
        nullable: true,
    })
    gapSec: number | null;

    @ApiProperty({
        description:
            'Есть ли у этой записи звук, который можно слушать на странице.',
        example: true,
        type: Boolean,
    })
    hasAudio: boolean;
}

/** Состав разговора из нескольких записей. */
export class CallPageConversationDto {
    @ApiProperty({
        description:
            'Порядковый номер записи, по ссылке на которую открыли ' +
            'страницу, если это не последняя запись разговора; иначе null. ' +
            'Страница при этом показывает весь разговор.',
        example: 1,
        type: Number,
        nullable: true,
    })
    openedRecord: number | null;

    @ApiProperty({
        description:
            'Записи разговора по порядку: смещение на общей оси, длительность, ' +
            'пауза перед записью и наличие звука.',
        type: [CallPageConversationRecordDto],
    })
    records: CallPageConversationRecordDto[];
}
