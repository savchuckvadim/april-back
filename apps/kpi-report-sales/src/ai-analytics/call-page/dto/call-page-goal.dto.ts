import { ApiProperty } from '@nestjs/swagger';
import { CHECKPOINT_TONES, type CheckpointTone } from '@lib/call-lib';
import { CALL_PAGE_TONES, type CallPageTone } from '../call-page.const';

/**
 * Раскладка «от цели» на странице звонка (03.12.2026): группы пунктов и
 * блок цели — достигнута ли цель, главный прокол и «за счёт чего». Считает
 * код при разборе по статусам пунктов; страница только подписывает.
 */

/** Группа пунктов методики. */
export class CallPageGroupDto {
    @ApiProperty({
        description: 'Код группы — тот же, что в поле group пунктов.',
        example: 'needs',
        type: String,
    })
    code: string;

    @ApiProperty({
        description: 'Название группы из методики; null — название не задано.',
        example: 'Потребности',
        type: String,
        nullable: true,
    })
    title: string | null;
}

/** Критерий уровня цели. */
export class CallPageGoalCriterionDto {
    @ApiProperty({
        description:
            'Формулировка пункта-критерия; пункта нет среди строк пунктов — ' +
            '«Пункт методики».',
        example: 'Назначил демонстрацию',
        type: String,
    })
    title: string;

    @ApiProperty({
        description:
            'Выполнен ли критерий: true — да, false — нет, null — не ' +
            'определить (спорно, не проверено, не относится к звонку или ' +
            'нет итога пункта).',
        example: false,
        type: Boolean,
        nullable: true,
    })
    met: boolean | null;

    @ApiProperty({
        description:
            'Тон критерия: good — выполнен, bad — нет, neutral — не определить.',
        enum: CHECKPOINT_TONES,
        example: 'bad',
    })
    tone: CheckpointTone;

    @ApiProperty({
        description: 'Цитата пункта из разговора; null — цитаты нет.',
        example: '«Давайте покажу вашему руководителю в четверг»',
        type: String,
        nullable: true,
    })
    quote: string | null;

    @ApiProperty({
        description:
            'Подсветка в расшифровке — тот же id, что у строки этого пункта ' +
            'в списке пунктов методики; null — подсветки нет.',
        example: 'methodology-3',
        type: String,
        nullable: true,
    })
    highlightId: string | null;

    @ApiProperty({
        description: 'Этот критерий — главный прокол цели.',
        example: true,
        type: Boolean,
    })
    mainFailure: boolean;
}

/** Уровень цели. */
export class CallPageGoalLevelDto {
    @ApiProperty({ description: 'Код уровня.', example: 'min', type: String })
    code: string;

    @ApiProperty({
        description: 'Название уровня.',
        example: 'Цель-минимум',
        type: String,
    })
    title: string;

    @ApiProperty({
        description: 'Уровень словами клиента; null — не задан в методике.',
        example: 'Клиент согласился на демонстрацию с руководителем',
        type: String,
        nullable: true,
    })
    text: string | null;

    @ApiProperty({
        description:
            'Достигнут ли уровень: true — да, false — нет, null — не определить.',
        example: false,
        type: Boolean,
        nullable: true,
    })
    achieved: boolean | null;

    @ApiProperty({
        description:
            'Тон уровня: good — достигнут, bad — не достигнут, neutral — не определить.',
        enum: CHECKPOINT_TONES,
        example: 'bad',
    })
    tone: CheckpointTone;

    @ApiProperty({
        description:
            'Итог уровня словами: «достигнута», «не достигнута», «не определить» ' +
            'или «не оценивается» (разговор до цели не дошёл).',
        example: 'не достигнута',
        type: String,
    })
    statusTitle: string;

    @ApiProperty({
        description:
            'Сколько критериев выполнено; null — число в сводке методики ' +
            'выключено видом разбора портала.',
        example: 1,
        type: Number,
        nullable: true,
    })
    met: number | null;

    @ApiProperty({
        description:
            'Сколько критериев всего; null — число в сводке методики ' +
            'выключено видом разбора портала.',
        example: 2,
        type: Number,
        nullable: true,
    })
    total: number | null;

    @ApiProperty({
        description: 'Критерии уровня по порядку.',
        type: [CallPageGoalCriterionDto],
    })
    criteria: CallPageGoalCriterionDto[];
}

/** Причина главного прокола. */
export class CallPageGoalCauseDto {
    @ApiProperty({
        description: 'Причина словами: что менеджер сделал не так.',
        example: 'Не выяснил рабочие задачи клиента',
        type: String,
    })
    text: string;

    @ApiProperty({
        description: 'Цитата пункта-причины; null — цитаты нет.',
        example: '«Сколько стоит?» — «Сто двадцать тысяч»',
        type: String,
        nullable: true,
    })
    quote: string | null;

    @ApiProperty({
        description:
            'Подсветка пункта-причины — тот же id, что у его строки в списке ' +
            'пунктов; null — подсветки нет.',
        example: 'methodology-5',
        type: String,
        nullable: true,
    })
    highlightId: string | null;
}

/** Главный прокол цели. */
export class CallPageGoalFailureDto {
    @ApiProperty({
        description: 'Код уровня из levels, к которому относится прокол.',
        example: 'min',
        type: String,
    })
    levelCode: string;

    @ApiProperty({
        description: 'Название этого уровня.',
        example: 'Цель-минимум',
        type: String,
    })
    levelTitle: string;

    @ApiProperty({
        description: 'Формулировка прокола.',
        example: 'Не договорился о демонстрации',
        type: String,
    })
    text: string;

    @ApiProperty({
        description:
            '«За счёт чего»: сработавшие причины, первая — первопричина; ' +
            'может быть пусто.',
        type: [CallPageGoalCauseDto],
    })
    causes: CallPageGoalCauseDto[];

    @ApiProperty({
        description:
            'Ошибок менеджера по методике не найдено («обстоятельства ' +
            'клиента») — из итога методики.',
        example: false,
        type: Boolean,
    })
    circumstances: boolean;
}

/** Блок цели звонка. */
export class CallPageGoalDto {
    @ApiProperty({
        description: 'Заголовок блока.',
        example: 'Цель презентации',
        type: String,
    })
    title: string;

    @ApiProperty({
        description:
            'Тон цели: good — достигнут старший уровень, warn — достигнут ' +
            'младший, bad — не достигнут ни один, neutral — не определить.',
        enum: CALL_PAGE_TONES,
        example: 'warn',
    })
    tone: CallPageTone;

    @ApiProperty({
        description:
            'Итог словами: «<уровень>: достигнута», «Цель не достигнута» или ' +
            '«Цель не определена: не все критерии удалось оценить»; разговор до ' +
            'цели не дошёл — «Цель не оценивается: разговор до неё не дошёл».',
        example: 'Цель-минимум: достигнута',
        type: String,
    })
    statusTitle: string;

    @ApiProperty({
        description: 'Уровни от старшего к младшему.',
        type: [CallPageGoalLevelDto],
    })
    levels: CallPageGoalLevelDto[];

    @ApiProperty({
        description:
            'Главный прокол; null — старший уровень достигнут или прокол не определить.',
        type: CallPageGoalFailureDto,
        nullable: true,
    })
    mainFailure: CallPageGoalFailureDto | null;
}
