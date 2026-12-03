import { ApiProperty } from '@nestjs/swagger';
import { CALL_PAGE_TONES, type CallPageTone } from '../call-page.const';

/**
 * Пункт строки «Итогов разговора» с местом в разговоре (задание focus-v3.4):
 * потребность, пункт «хвоста» или блок 5К. Отдаются только пункты, место
 * которых нашлось в расшифровке.
 */
export class CallPageFactItemDto {
    @ApiProperty({
        description:
            'Подпись пункта: потребность или название пункта чек-листа.',
        example: 'Реакция на цену',
        type: String,
    })
    label: string;

    @ApiProperty({
        description:
            'Окраска: good — хорошо, bad — плохо, warn — обратить внимание, ' +
            'neutral — просто сведение.',
        enum: CALL_PAGE_TONES,
        example: 'good',
    })
    tone: CallPageTone;

    @ApiProperty({
        description:
            'Подсветка места в расшифровке (id из `sectionHighlights`) — ' +
            'кнопка «Показать в разговоре».',
        example: 'hvost-2',
        type: String,
    })
    highlightId: string;
}

/**
 * Строка значения «Чек-лист ХВОСТ» / «Чек-лист 5К» со своей окраской: итог
 * блока, пункт разбора по его результату, строка вывода или прочий текст.
 */
export class CallPageFactLineDto {
    @ApiProperty({
        description:
            'Текст строки: итог блока («выполнен.» / «не выполнен.» / «не ' +
            'оценён.» — итога нет, например связь прервалась) или строка ' +
            'текста разбора как есть — пункт чек-листа, строка вывода ' +
            '(«ИТОГ: …») или прочий текст. Каждая строка разбора — отдельной ' +
            'строкой, к соседним не приклеивается.',
        example: '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен переход на расширенный доступ.',
        type: String,
    })
    text: string;

    @ApiProperty({
        description:
            'Окраска строки. Пункт чек-листа: при ответах по пунктам в ' +
            'разборе — по ответу на его блок (good — выполнен, bad — нет, ' +
            'neutral — не оценивался, блок не распознан или явная отметка ' +
            'текста прямо против ответа); без них — по ' +
            'тексту (good — отметка ✓ или «да», bad — ✗, «нет», «не ' +
            'выяснено», пустое значение, warn — «частично», neutral — не ' +
            'дошли, неприменимо или по тексту не понять). Итог блока и ' +
            'строка вывода — окраска итога блока (то же, что `tone` строки ' +
            'итогов: выполнен — good, не выполнен — bad, не оценён — ' +
            'neutral); прочий текст — neutral.',
        enum: CALL_PAGE_TONES,
        example: 'good',
    })
    tone: CallPageTone;
}

/** Строка «Итогов разговора»: показатель, значение и места в разговоре. */
export class CallPageFactDto {
    @ApiProperty({
        description: 'Название показателя разговора для строки «Итоги».',
        example: 'Следующий шаг',
        type: String,
    })
    label: string;

    @ApiProperty({
        description: 'Значение словами, готовое к показу.',
        example: 'Показ системы: в четверг в 11:00',
        type: String,
    })
    value: string;

    @ApiProperty({
        description:
            'Окраска значения: good — хорошо, bad — плохо, warn — обратить ' +
            'внимание, neutral — просто сведение.',
        enum: CALL_PAGE_TONES,
        example: 'good',
    })
    tone: CallPageTone;

    @ApiProperty({
        description:
            'Подсветка этого показателя в расшифровке (id из `highlights`): ' +
            'у потребностей, показа и следующего шага — момент разговора, ' +
            'у цены — первая названная цена; null — подсветки нет.',
        example: 'moment-3',
        type: String,
        nullable: true,
    })
    highlightId: string | null;

    @ApiProperty({
        description:
            'Пункты строки с местом в разговоре (задание focus-v3.4): у ' +
            '«Потребностей» — потребности, у «Чек-лист ХВОСТ» и «Чек-лист 5К» ' +
            '— раскрытые пункты; пусто — пунктов с местом нет или прежний разбор.',
        type: [CallPageFactItemDto],
    })
    items: CallPageFactItemDto[];

    @ApiProperty({
        description:
            'Значение по строкам, каждая со своей окраской — у «Чек-лист ' +
            'ХВОСТ» и «Чек-лист 5К»: первая строка — итог блока, дальше ' +
            'строки текста разбора по порядку. Пусто — у остальных строк ' +
            'итогов и когда пункты в тексте разбора не распознаны: тогда ' +
            'значение показывается целиком (`value` с окраской `tone`). ' +
            '`value` и `tone` заполнены всегда, как раньше.',
        type: [CallPageFactLineDto],
        example: [
            { text: 'не выполнен.', tone: 'bad' },
            {
                text: '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✓ понравился поиск.',
                tone: 'good',
            },
            {
                text: '3. РЕАКЦИЯ НА ЦЕНУ — ✗ цена не прозвучала.',
                tone: 'bad',
            },
            {
                text: '5. ВЫХОД НА РЕШЕНИЕ — не дошли: связь прервалась.',
                tone: 'neutral',
            },
            { text: 'ИТОГ: хвост не пройден.', tone: 'bad' },
        ],
    })
    lines: CallPageFactLineDto[];
}
