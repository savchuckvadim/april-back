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
 * блока, пункт разбора по его результату или строка вывода.
 */
export class CallPageFactLineDto {
    @ApiProperty({
        description:
            'Текст строки как в разборе: итог блока («выполнен.» / «не ' +
            'выполнен.»), пункт чек-листа или строка вывода («ИТОГ: …»). ' +
            'Продолжение пункта на следующих строках разбора — в том же ' +
            'тексте через перенос строки (\\n).',
        example: '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен переход на расширенный доступ.',
        type: String,
    })
    text: string;

    @ApiProperty({
        description:
            'Окраска строки: у пункта — по его результату (good — выполнен, ' +
            'bad — не выполнен, warn — выполнен частично, neutral — не ' +
            'оценивался: не дошли, неприменимо); у итога блока, строки ' +
            'вывода и текста без своего результата — окраска итога блока ' +
            '(то же, что `tone` строки итогов).',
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
            'пункты разбора с окраской по результату пункта и строка вывода. ' +
            'Пусто — у остальных строк итогов и когда пункты в тексте разбора ' +
            'не распознаны: тогда значение показывается целиком (`value` ' +
            'с окраской `tone`). `value` и `tone` заполнены всегда, как раньше.',
        type: [CallPageFactLineDto],
    })
    lines: CallPageFactLineDto[];
}
