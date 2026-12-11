import { ApiProperty } from '@nestjs/swagger';
import { IsEnum, IsNotEmpty, IsString, MaxLength } from 'class-validator';
import { DbCleanupTargetEnum } from '../lib/db-cleanup-targets';

/** Одна таблица базы с размером. */
export class DbTableDto {
    @ApiProperty({
        description: 'Имя таблицы в базе.',
        type: String,
        example: 'telescope_entries',
    })
    name!: string;

    @ApiProperty({
        description: 'Движок хранения таблицы (обычно InnoDB).',
        type: String,
        nullable: true,
        example: 'InnoDB',
    })
    engine!: string | null;

    @ApiProperty({
        description:
            'Примерное число строк: InnoDB хранит оценку, а не точный счёт. ' +
            'Для больших таблиц ошибка может быть десятки процентов.',
        type: Number,
        example: 4_700_000,
    })
    approxRows!: number;

    @ApiProperty({
        description: 'Сколько занимают данные таблицы, в байтах.',
        type: Number,
        example: 5_400_000_000,
    })
    dataBytes!: number;

    @ApiProperty({
        description: 'Сколько занимают индексы таблицы, в байтах.',
        type: Number,
        example: 460_000_000,
    })
    indexBytes!: number;

    @ApiProperty({
        description:
            'Данные и индексы вместе, в байтах. По этому полю список отсортирован.',
        type: Number,
        example: 5_860_000_000,
    })
    totalBytes!: number;

    @ApiProperty({
        description:
            'Место, которое таблица держит за собой, но не использует, в байтах.',
        type: Number,
        example: 4_194_304,
    })
    freeBytes!: number;

    @ApiProperty({
        description: 'Когда таблица создана (по данным MySQL).',
        type: String,
        format: 'date-time',
        nullable: true,
        example: '2024-07-22T10:00:00.000Z',
    })
    createdAt!: string | null;

    @ApiProperty({
        description:
            'Последнее изменение по данным MySQL. Для InnoDB часто пусто ' +
            'и сбрасывается при перезапуске сервера базы — ориентир, не факт.',
        type: String,
        format: 'date-time',
        nullable: true,
        example: null,
    })
    updatedAt!: string | null;

    @ApiProperty({
        description:
            'Ключ очистки, в которую входит таблица; пусто — таблицу очищать нельзя.',
        enum: DbCleanupTargetEnum,
        nullable: true,
        example: DbCleanupTargetEnum.TELESCOPE,
    })
    cleanupTarget!: DbCleanupTargetEnum | null;
}

/** Набор таблиц, который разрешено очистить. */
export class DbCleanupTargetDto {
    @ApiProperty({
        description: 'Ключ очистки. Его же нужно ввести для подтверждения.',
        enum: DbCleanupTargetEnum,
        example: DbCleanupTargetEnum.TELESCOPE,
    })
    target!: DbCleanupTargetEnum;

    @ApiProperty({
        description: 'Название для людей.',
        type: String,
        example: 'Laravel Telescope',
    })
    label!: string;

    @ApiProperty({
        description: 'Что это за данные и почему их можно удалить.',
        type: String,
        example: 'Отладочный журнал старого приложения на Laravel.',
    })
    description!: string;

    @ApiProperty({
        description: 'Таблицы, которые будут очищены.',
        type: [String],
        example: ['telescope_entries_tags', 'telescope_entries'],
    })
    tables!: string[];

    @ApiProperty({
        description: 'Сколько занимают эти таблицы вместе, в байтах.',
        type: Number,
        example: 5_970_000_000,
    })
    totalBytes!: number;

    @ApiProperty({
        description: 'Примерное число строк во всех таблицах набора.',
        type: Number,
        example: 9_400_000,
    })
    approxRows!: number;

    @ApiProperty({
        description: 'Дата самой свежей записи. Пусто — записей нет совсем.',
        type: String,
        format: 'date-time',
        nullable: true,
        example: '2024-10-26T18:41:00.000Z',
    })
    newestRecordAt!: string | null;

    @ApiProperty({
        description:
            'Почему очистка сейчас запрещена (например, запись снова идёт). ' +
            'Пусто — очищать можно.',
        type: String,
        nullable: true,
        example: null,
    })
    blockReason!: string | null;
}

/** Обзор раздела «База данных». */
export class DbTablesOverviewDto {
    @ApiProperty({
        description: 'Сколько занимают все таблицы базы вместе, в байтах.',
        type: Number,
        example: 7_217_000_000,
    })
    totalBytes!: number;

    @ApiProperty({
        description: 'Таблицы базы, самые большие сверху.',
        type: [DbTableDto],
    })
    tables!: DbTableDto[];

    @ApiProperty({
        description: 'Наборы таблиц, которые разрешено очистить.',
        type: [DbCleanupTargetDto],
    })
    cleanupTargets!: DbCleanupTargetDto[];
}

/** Запрос на очистку набора таблиц. */
export class DbCleanupRequestDto {
    @ApiProperty({
        description:
            'Какой набор таблиц очистить. Только из разрешённого списка.',
        enum: DbCleanupTargetEnum,
        example: DbCleanupTargetEnum.TELESCOPE,
    })
    @IsEnum(DbCleanupTargetEnum)
    target!: DbCleanupTargetEnum;

    @ApiProperty({
        description:
            'Подтверждение: ключ набора, введённый человеком вручную. ' +
            'Должен совпасть с target, иначе очистка не выполняется.',
        type: String,
        example: 'telescope',
    })
    @IsString()
    @IsNotEmpty()
    @MaxLength(64)
    confirm!: string;
}

/** Итог очистки. */
export class DbCleanupResultDto {
    @ApiProperty({
        description: 'Какой набор очищен.',
        enum: DbCleanupTargetEnum,
        example: DbCleanupTargetEnum.TELESCOPE,
    })
    target!: DbCleanupTargetEnum;

    @ApiProperty({
        description: 'Очищенные таблицы.',
        type: [String],
        example: ['telescope_entries_tags', 'telescope_entries'],
    })
    tables!: string[];

    @ApiProperty({
        description: 'Сколько занимали таблицы до очистки, в байтах.',
        type: Number,
        example: 5_970_000_000,
    })
    freedBytes!: number;

    @ApiProperty({
        description: 'Когда очистка завершилась.',
        type: String,
        format: 'date-time',
        example: '2026-12-11T18:30:00.000Z',
    })
    cleanedAt!: string;
}
