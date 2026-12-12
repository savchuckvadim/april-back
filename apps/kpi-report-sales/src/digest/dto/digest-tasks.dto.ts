import { ApiProperty } from '@nestjs/swagger';

/**
 * Задачи Битрикса в дневном дайджесте: числа рядом с «План CRM» у
 * сотрудника и в сводке, метаданные подсчёта у отчёта. Валидаторов нет —
 * DTO только исходящие; Swagger-описания полные, чтобы orval собрал типы
 * фронта. Учитываются задачи группы обзвона портала, ответственный —
 * сотрудник; «закрыта» — «ждёт контроля» или «завершена»; задача, закрытая
 * до дня, не считается нигде. Время — по часовому поясу портала, начало
 * рабочего дня (T0) — по графику портала.
 */

/** «С утра»: стояли на день к началу рабочего дня. */
export class KpiDigestTasksMorningDto {
    @ApiProperty({
        description:
            'Задачи, созданные до начала рабочего дня, открытые в его начало ' +
            'и со сроком в этот момент внутри дня.',
        type: Number,
        example: 20,
    })
    total: number;

    @ApiProperty({
        description:
            'Из них поставлены ночью или до начала рабочего дня — созданы ' +
            'между 00:00 и началом рабочего дня этой даты.',
        type: Number,
        example: 2,
    })
    night: number;
}

/**
 * «Хоть раз за день»: части morning + addedCreated + addedMovedIn +
 * beforeStart дают total; movedAway пересекается с ними.
 */
export class KpiDigestTasksEverDto {
    @ApiProperty({
        description:
            'Задачи, которые хоть в один уже наступивший момент дня были ' +
            'открыты и имели срок внутри дня. Задачи с текущим сроком раньше ' +
            'дня или без срока сюда не попадают (срок не переносят в прошлое).',
        type: Number,
        example: 127,
    })
    total: number;

    @ApiProperty({
        description:
            'Из них стояли на день уже в начале рабочего дня («С утра»).',
        type: Number,
        example: 20,
    })
    morning: number;

    @ApiProperty({
        description:
            'Из них созданы после начала рабочего дня со сроком в этот день ' +
            '(например, массовая раздача обзвона).',
        type: Number,
        example: 101,
    })
    addedCreated: number;

    @ApiProperty({
        description:
            'Из них существовали раньше, а в день попали после начала ' +
            'рабочего дня: срок перенесли в этот день или задачу переоткрыли.',
        type: Number,
        example: 5,
    })
    addedMovedIn: number;

    @ApiProperty({
        description:
            'Из них стояли на день только до начала рабочего дня: закрыты ' +
            'или перенесены раньше; у сегодняшнего дня до начала рабочего ' +
            'дня — все задачи дня.',
        type: Number,
        example: 1,
    })
    beforeStart: number;

    @ApiProperty({
        description:
            'Из них «уехали»: стояли на день, но текущий срок вне дня ' +
            '(перенесены на другие дни). Пересекается с частями выше.',
        type: Number,
        example: 11,
    })
    movedAway: number;
}

/** «Сейчас на день»: текущий срок внутри дня. */
export class KpiDigestTasksNowDto {
    @ApiProperty({
        description:
            'Задачи, чей текущий срок внутри дня (кроме закрытых до этого дня).',
        type: Number,
        example: 116,
    })
    total: number;

    @ApiProperty({
        description: 'Из них закрыты в этот же день.',
        type: Number,
        example: 90,
    })
    closedInDay: number;

    @ApiProperty({
        description: 'Из них закрыты позже этого дня.',
        type: Number,
        example: 4,
    })
    closedLater: number;

    @ApiProperty({
        description: 'Из них до сих пор открыты.',
        type: Number,
        example: 22,
    })
    open: number;
}

/** «Закрыто за день» с разбивкой по сроку. */
export class KpiDigestTasksClosedDto {
    @ApiProperty({
        description: 'Задачи, закрытые в этот день (любой срок).',
        type: Number,
        example: 962,
    })
    total: number;

    @ApiProperty({
        description: 'Из них со сроком в этот же день.',
        type: Number,
        example: 249,
    })
    inDay: number;

    @ApiProperty({
        description:
            'Из них старые просроченные — срок раньше этого дня (разбор завала).',
        type: Number,
        example: 554,
    })
    overdue: number;

    @ApiProperty({
        description: 'Из них со сроком позже этого дня (закрыты заранее).',
        type: Number,
        example: 150,
    })
    future: number;

    @ApiProperty({
        description: 'Из них без срока.',
        type: Number,
        example: 9,
    })
    noDeadline: number;
}

/** Числа по задачам дня (сотрудник или сводка). */
export class KpiDigestTasksCountersDto {
    @ApiProperty({
        description:
            '«С утра»; null — сегодняшний рабочий день ещё не начался ' +
            '(подсчёт раньше начала рабочего дня).',
        type: KpiDigestTasksMorningDto,
        nullable: true,
    })
    morning: KpiDigestTasksMorningDto | null;

    @ApiProperty({
        description:
            '«Хоть раз за день» с разбивкой, как задача попала в день.',
        type: KpiDigestTasksEverDto,
    })
    ever: KpiDigestTasksEverDto;

    @ApiProperty({
        description: '«Сейчас на день» с разбивкой по закрытию.',
        type: KpiDigestTasksNowDto,
    })
    now: KpiDigestTasksNowDto;

    @ApiProperty({
        description: '«Закрыто за день» с разбивкой по сроку.',
        type: KpiDigestTasksClosedDto,
    })
    closed: KpiDigestTasksClosedDto;
}

/** Метаданные подсчёта задач дня у отчёта. */
export class KpiDigestTasksMetaDto {
    @ApiProperty({
        description:
            'Задачи в дайджесте включены на портале (настройка ' +
            '«Дайджест: задачи Битрикса»). Выключено — чисел нет, задачи не читались.',
        type: Boolean,
        example: true,
    })
    enabled: boolean;

    @ApiProperty({
        description:
            'Начало рабочего дня по графику портала (граница «С утра»), ISO; ' +
            'null — задачи не считались.',
        type: String,
        nullable: true,
        example: '2026-12-11T06:00:00.000Z',
    })
    dayStart: string | null;

    @ApiProperty({
        description:
            'Когда посчитаны задачи (самый ранний подсчёт среди сотрудников ' +
            'ответа), ISO; null — задачи не считались (выключено, группа ' +
            'обзвона не задана или Битрикс недоступен — причина в warnings).',
        type: String,
        nullable: true,
        example: '2026-12-11T15:02:11.000Z',
    })
    computedAt: string | null;

    @ApiProperty({
        description:
            'История или выгрузка задач обрезаны предохранителем — «С утра» ' +
            'и «Хоть раз за день» занижены (предупреждение в warnings).',
        type: Boolean,
        example: false,
    })
    truncated: boolean;
}
