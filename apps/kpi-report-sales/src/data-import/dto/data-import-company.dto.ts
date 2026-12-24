import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IMPORT_CURRENCIES,
    IMPORT_REQUISITE_TYPES,
    ImportCompanyDraft,
    ImportContactDraft,
    ImportCurrency,
    ImportRequisiteType,
} from '@lib/data-import';
import {
    DataImportCompetitorDto,
    DataImportPersonDto,
    DataImportPhoneDto,
} from './data-import-value.dto';

/** Контакт компании: одна строка файла. */
export class DataImportContactDto implements ImportContactDraft {
    @ApiProperty({
        description:
            'Номер строки файла, из которой взят контакт: контакты не склеиваются, в массиве всегда одна строка.',
        type: [Number],
        example: [2],
    })
    rowNumbers: number[];

    @ApiProperty({
        description:
            'Фамилия. Без ФИО — должность; без ФИО и должности — название компании.',
        type: String,
        nullable: true,
        example: 'Петрова',
    })
    lastName: string | null;

    @ApiProperty({
        description: 'Имя. Без ФИО — «—»; без ФИО и должности — «Контакт».',
        type: String,
        example: 'Анна',
    })
    name: string;

    @ApiProperty({
        description: 'Отчество.',
        type: String,
        nullable: true,
        example: 'Сергеевна',
    })
    secondName: string | null;

    @ApiProperty({
        description: 'Должность контакта.',
        type: String,
        nullable: true,
        example: 'Главный бухгалтер',
    })
    position: string | null;

    @ApiProperty({
        description:
            'Телефоны специалиста (мобильные и городские) без повторов.',
        type: [DataImportPhoneDto],
    })
    phones: DataImportPhoneDto[];

    @ApiProperty({
        description: 'Почты специалиста без повторов, в нижнем регистре.',
        type: [String],
        example: ['petrova@example.ru'],
    })
    emails: string[];

    @ApiPropertyOptional({
        description:
            'Сколько платят по строке этого человека; в ячейке пусто — null. У файлов, загруженных до 24.12.2026, поля нет.',
        type: Number,
        nullable: true,
        example: 53085.9,
    })
    amount?: number | null;

    @ApiPropertyOptional({
        description:
            'Валюта суммы контакта; пусто в файле — RUB. У файлов, загруженных до 24.12.2026, поля нет.',
        type: String,
        enum: IMPORT_CURRENCIES,
        example: 'RUB',
    })
    currency?: ImportCurrency;

    @ApiPropertyOptional({
        description:
            'Конкуренты из строки этого человека. У файлов, загруженных до 24.12.2026, поля нет.',
        type: [DataImportCompetitorDto],
    })
    competitors?: DataImportCompetitorDto[];
}

/** Компания после склейки строк — то, что будет создано в Битриксе. */
export class DataImportCompanyDto implements ImportCompanyDraft {
    @ApiProperty({
        description:
            'Ключ склейки: inn:<ИНН> или title:<название в нижнем регистре>.',
        type: String,
        example: 'inn:6104004378',
    })
    groupKey: string;

    @ApiProperty({
        description: 'Номера строк файла, склеенных в компанию.',
        type: [Number],
        example: [3, 5],
    })
    rowNumbers: number[];

    @ApiProperty({
        description: 'Название компании — из первой строки группы.',
        type: String,
        example: 'СПССОК Восход',
    })
    title: string;

    @ApiProperty({
        description:
            'ИНН (валидный по контрольной сумме). Пишется в наше поле ИНН, даже если реквизит не создастся.',
        type: String,
        nullable: true,
        example: '6104004378',
    })
    inn: string | null;

    @ApiProperty({
        description:
            'Шаблон реквизита по длине ИНН: ORGANIZATION (10 цифр) или IP (12 цифр).',
        type: String,
        enum: IMPORT_REQUISITE_TYPES,
        nullable: true,
        example: 'ORGANIZATION',
    })
    requisiteType: ImportRequisiteType | null;

    @ApiProperty({
        description:
            'Будет ли создан реквизит: достаточно валидного ИНН; юридический адрес добавляется, если он есть.',
        type: Boolean,
        example: false,
    })
    canCreateRequisite: boolean;

    @ApiProperty({
        description: 'ФИО ИП из названия — для реквизита «ИП».',
        type: DataImportPersonDto,
        nullable: true,
    })
    ipPerson: DataImportPersonDto | null;

    @ApiProperty({
        description: 'Регион — строкой.',
        type: String,
        nullable: true,
        example: 'Ростовская область',
    })
    region: string | null;

    @ApiProperty({
        description: 'Юридический адрес — для реквизита.',
        type: String,
        nullable: true,
        example: 'г. Ростов-на-Дону, ул. Садовая, д. 1',
    })
    legalAddress: string | null;

    @ApiProperty({
        description: 'Источник клиента.',
        type: String,
        nullable: true,
        example: 'Холодный обзвон',
    })
    source: string | null;

    @ApiProperty({
        description: 'Сегмент клиента — строкой.',
        type: String,
        nullable: true,
        example: 'Коммерция',
    })
    segment: string | null;

    @ApiProperty({
        description: 'Название списка (базы), из которого клиент.',
        type: String,
        nullable: true,
        example: 'База Ростов 2026',
    })
    listName: string | null;

    @ApiProperty({
        description:
            'Сколько платят: сумма всех строк компании — для поля «деньги» вместе с валютой.',
        type: Number,
        nullable: true,
        example: 106171.8,
    })
    amount: number | null;

    @ApiProperty({
        description: 'Валюта суммы; пусто в файле — RUB.',
        type: String,
        enum: IMPORT_CURRENCIES,
        example: 'RUB',
    })
    currency: ImportCurrency;

    @ApiProperty({
        description: 'Конкуренты компании без повторов (из всех её строк).',
        type: [DataImportCompetitorDto],
    })
    competitors: DataImportCompetitorDto[];

    @ApiProperty({
        description:
            'Комментарий компании: комментарии строк, приписки к телефонам и строки «человек — конкурент — сумма», по строке на каждый.',
        type: String,
        nullable: true,
        example: 'Перезвонить\n+79282132288: доп. личный',
    })
    comment: string | null;

    @ApiProperty({
        description: 'Телефоны компании (секретариат).',
        type: [DataImportPhoneDto],
    })
    phones: DataImportPhoneDto[];

    @ApiProperty({
        description: 'Почты компании.',
        type: [String],
        example: ['info@example.ru'],
    })
    emails: string[];

    @ApiProperty({
        description: 'Контакты компании: по одному на строку файла.',
        type: [DataImportContactDto],
    })
    contacts: DataImportContactDto[];
}
