import { ApiProperty } from '@nestjs/swagger';
import {
    CALL_PAGE_HIGHLIGHT_KINDS,
    CALL_PAGE_SPEAKERS,
    CALL_PAGE_TONES,
    type CallPageHighlightKind,
    type CallPageSpeaker,
    type CallPageTone,
} from '../call-page.const';
import { CallPageRecordPlaceDto } from './call-page-conversation.dto';

// Строка «Итогов» и её пункты — в call-page-fact.dto.ts (лимит файла).
export {
    CallPageFactDto,
    CallPageFactItemDto,
    CallPageFactLineDto,
} from './call-page-fact.dto';
// Блок методики — в call-page-methodology.dto.ts (лимит файла).
export {
    CallPageCheckpointDto,
    CallPageMethodologyDto,
} from './call-page-methodology.dto';

export class CallPageSectionDto {
    @ApiProperty({
        description: 'Название раздела разговора.',
        example: 'Работа с возражениями',
        type: String,
    })
    title: string;

    @ApiProperty({
        description:
            'Оценка раздела от 1 до 10; null — раздел оценён без балла или ' +
            'оценки скрыты видом разбора.',
        example: 6,
        type: Number,
        nullable: true,
    })
    score: number | null;

    @ApiProperty({
        description: 'Разбор раздела: что было сделано и как.',
        example: 'Менеджер ответил на «дорого» скидкой, не выяснив причину.',
        type: String,
        nullable: true,
    })
    analysis: string | null;

    @ApiProperty({
        description: 'Как было в разговоре — слова менеджера.',
        example: '«Могу сделать скидку десять процентов»',
        type: String,
        nullable: true,
    })
    asWas: string | null;

    @ApiProperty({
        description: 'Что в этом месте слабо.',
        example: 'Скидка предложена до выяснения причины возражения.',
        type: String,
        nullable: true,
    })
    weaknesses: string | null;

    @ApiProperty({
        description:
            'Совет: как стоило поступить; null — совета нет или рекомендации ' +
            'этому зрителю не отдаются.',
        example: 'Сначала уточнить, с чем клиент сравнивает цену.',
        type: String,
        nullable: true,
    })
    advice: string | null;

    @ApiProperty({
        description:
            'Варианты фраз, которыми можно было ответить; пусто — их нет или ' +
            'рекомендации этому зрителю не отдаются.',
        example: ['«А с чем вы сравниваете?»'],
        type: [String],
    })
    alternatives: string[];

    @ApiProperty({
        description:
            'Цитата-доказательство оценки раздела — дословно из разговора ' +
            '(задание focus-v3.4); null — прежний разбор или этап не прозвучал.',
        example: 'а какие задачи у бухгалтерии сейчас?',
        type: String,
        nullable: true,
    })
    quote: string | null;

    @ApiProperty({
        description:
            'Подсветка цитаты «как было» в расшифровке (id из ' +
            '`sectionHighlights`); null — цитаты нет или она не нашлась в ' +
            'тексте разговора.',
        example: 'section-1',
        type: String,
        nullable: true,
    })
    highlightId: string | null;
}

export class CallPageObjectionDto {
    @ApiProperty({
        description: 'Возражение клиента в формулировке разбора.',
        example: 'Дорого',
        type: String,
    })
    text: string;

    @ApiProperty({
        description:
            'Подпись возражения: тема из справочника тем («Уже есть другая ' +
            'система»); темы нет или тема «Другое» — категория возражения.',
        example: 'Уже есть другая система',
        type: String,
    })
    categoryTitle: string;

    @ApiProperty({
        description:
            'Отработано ли возражение; null — разбор этого не определил.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    handled: boolean | null;

    @ApiProperty({
        description: 'Как менеджер отреагировал на возражение.',
        example: 'Предложил скидку, причину не уточнил.',
        type: String,
        nullable: true,
    })
    handling: string | null;

    @ApiProperty({
        description: 'Дословная цитата клиента.',
        example: 'Нет, спасибо, это дорого',
        type: String,
        nullable: true,
    })
    quote: string | null;

    @ApiProperty({
        description:
            'Чем закончилось: разговор продолжился, клиент согласился или ушёл.',
        example: 'клиент ушёл из разговора',
        type: String,
        nullable: true,
    })
    outcomeTitle: string | null;

    @ApiProperty({
        description:
            'Подсветка этого возражения в расшифровке (id из `highlights`); ' +
            'null — подсветки нет.',
        example: 'objection-1',
        type: String,
        nullable: true,
    })
    highlightId: string | null;
}

export class CallPageSegmentDto extends CallPageRecordPlaceDto {
    @ApiProperty({
        description: 'Номер реплики в расшифровке, с нуля.',
        example: 12,
        type: Number,
    })
    index: number;

    @ApiProperty({
        description:
            'Начало реплики, секунд от начала записи (у разговора из ' +
            'нескольких записей — от начала всего разговора); null — ' +
            'расшифровка без таймкодов.',
        example: 94.2,
        type: Number,
        nullable: true,
    })
    startSec: number | null;

    @ApiProperty({
        description: 'Конец реплики, секунд от начала записи.',
        example: 101.7,
        type: Number,
        nullable: true,
    })
    endSec: number | null;

    @ApiProperty({
        description:
            'Кто говорит: manager — менеджер, client — клиент; null — ' +
            'неизвестно (запись в один канал).',
        enum: CALL_PAGE_SPEAKERS,
        example: 'client',
        nullable: true,
    })
    speaker: CallPageSpeaker | null;

    @ApiProperty({
        description: 'Текст реплики.',
        example: 'Нет, спасибо, у нас уже всё есть, и это дорого.',
        type: String,
    })
    text: string;
}

export class CallPageHighlightDto extends CallPageRecordPlaceDto {
    @ApiProperty({
        description: 'Идентификатор подсветки в пределах страницы.',
        example: 'objection-1',
        type: String,
    })
    id: string;

    @ApiProperty({
        description:
            'Вид подсветки: signal — ошибка менеджера, objection — ' +
            'возражение, risk — сигнал риска, methodology — пункт методики, ' +
            'issue — сбой не по вине разговора, price — названная цена, ' +
            'moment — момент разговора: начало выяснения потребностей, ' +
            'презентации, договорённость о следующем шаге; section — место ' +
            'раздела разбора; need — потребность клиента, hvost — пункт ' +
            '«хвоста», five_k — блок 5К (section, need, hvost и five_k — ' +
            'только в `sectionHighlights`).',
        enum: CALL_PAGE_HIGHLIGHT_KINDS,
        example: 'objection',
    })
    kind: CallPageHighlightKind;

    @ApiProperty({
        description: 'Название группы для бейджа.',
        example: 'Возражения',
        type: String,
    })
    kindTitle: string;

    @ApiProperty({
        description: 'Подпись подсветки.',
        example: 'Цена: дорого',
        type: String,
    })
    label: string;

    @ApiProperty({
        description: 'Окраска: good, bad, warn или neutral.',
        enum: CALL_PAGE_TONES,
        example: 'bad',
    })
    tone: CallPageTone;

    @ApiProperty({
        description: 'Дословная цитата из разбора.',
        example: 'Нет, спасибо, это дорого',
        type: String,
        nullable: true,
    })
    quote: string | null;

    @ApiProperty({
        description: 'Пояснение одной фразой.',
        example: 'Менеджер не ответил по существу',
        type: String,
        nullable: true,
    })
    note: string | null;

    @ApiProperty({
        description:
            'Номера реплик расшифровки, которые нужно подсветить; пусто — ' +
            'место в расшифровке не найдено.',
        example: [12, 13],
        type: [Number],
    })
    segmentIndexes: number[];

    @ApiProperty({
        description:
            'С какой секунды включить запись; null — время неизвестно. У ' +
            'разговора из нескольких записей — секунда общей оси, а ' +
            'секунда внутри записи — в поле «recordStartSec».',
        example: 94.2,
        type: Number,
        nullable: true,
    })
    startSec: number | null;
}
