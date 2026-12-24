import { ApiProperty } from '@nestjs/swagger';
import {
    IMPORT_COLUMN_KEYS,
    IMPORT_COLUMN_OUTCOMES,
    IMPORT_DESTINATION_ENTITIES,
    IMPORT_DESTINATION_OUTCOMES,
    IMPORT_DESTINATION_PROBLEMS,
    ImportColumnDestination,
    ImportColumnKey,
    ImportColumnOutcome,
    ImportColumnReportRow,
    ImportDestinationEntity,
    ImportDestinationOutcome,
    ImportDestinationProblem,
} from '@lib/data-import';

/** Одно место в Битриксе, куда уходят значения колонки. */
export class DataImportColumnDestinationDto implements ImportColumnDestination {
    @ApiProperty({
        description:
            'Сущность Битрикса: company — компания, contact — контакт, requisite — реквизит компании.',
        type: String,
        enum: IMPORT_DESTINATION_ENTITIES,
        example: 'company',
    })
    entity: ImportDestinationEntity;

    @ApiProperty({
        description:
            'Название поля: у стандартных — по-русски, как в карточке Битрикса («Телефон»), у полей портала — подпись поля на портале.',
        type: String,
        example: 'Регион (ОП Ростов)',
    })
    fieldTitle: string;

    @ApiProperty({
        description:
            'UF-имя поля компании или контакта портала (чьё — см. entity) — для ссылки на настройки поля. Стандартное поле или поля на портале нет — null.',
        type: String,
        nullable: true,
        example: 'UF_CRM_1791463469310',
    })
    fieldName: string | null;

    @ApiProperty({
        description:
            'write — запишем сюда; no_field — пропустим: подходящего поля на портале нет; unchecked — поля портала не проверены (портал не ответил).',
        type: String,
        enum: IMPORT_DESTINATION_OUTCOMES,
        example: 'write',
    })
    outcome: ImportDestinationOutcome;

    @ApiProperty({
        description:
            'Почему пропустим (только при no_field): missing — поля нет, wrong_type — поле другого типа, not_connected — поле есть, но не подключено к загрузке. Иначе null.',
        type: String,
        enum: IMPORT_DESTINATION_PROBLEMS,
        nullable: true,
        example: null,
    })
    problem: ImportDestinationProblem | null;
}

/** Колонка файла напротив того, куда она запишется в Битриксе. */
export class DataImportColumnReportRowDto implements ImportColumnReportRow {
    @ApiProperty({
        description: 'Заголовок колонки как в файле.',
        type: String,
        example: 'Область',
    })
    header: string;

    @ApiProperty({
        description:
            'Ключ нашей колонки, которой соответствует заголовок; колонку не распознали — null.',
        type: String,
        enum: IMPORT_COLUMN_KEYS,
        nullable: true,
        example: 'region',
    })
    key: ImportColumnKey | null;

    @ApiProperty({
        description:
            'Название нашей колонки (как в шаблоне); колонку не распознали — null.',
        type: String,
        nullable: true,
        example: 'Регион',
    })
    title: string | null;

    @ApiProperty({
        description:
            'Сколько строк файла с непустой ячейкой в этой колонке. null — неизвестно (колонка не распознана или файл загружен до 13.12.2026).',
        type: Number,
        nullable: true,
        example: 47,
    })
    filledRows: number | null;

    @ApiProperty({
        description:
            'Что будет с колонкой: write — запишем (хотя бы в одно место); no_field — пропустим, на портале нет подходящего поля; unchecked — поля портала не проверены; unrecognized — колонку не распознали; empty — колонка пустая во всех строках.',
        type: String,
        enum: IMPORT_COLUMN_OUTCOMES,
        example: 'write',
    })
    outcome: ImportColumnOutcome;

    @ApiProperty({
        description:
            'Куда уходят значения колонки: одна колонка может писаться в несколько мест (конкурент — в «Конкуренты», «Комплект конкурента» и исходным текстом). У нераспознанной — пусто.',
        type: [DataImportColumnDestinationDto],
    })
    destinations: DataImportColumnDestinationDto[];
}

/** Ответ: колонки файла и куда они запишутся. */
export class DataImportColumnsResponseDto {
    @ApiProperty({
        description:
            'Поля портала проверены. false — портал не ответил: про поля компании и контакта сказано «не проверены», проверка повторится перед записью.',
        type: Boolean,
        example: true,
    })
    portalChecked: boolean;

    @ApiProperty({
        description:
            'Колонки файла: распознанные — в порядке файла, затем нераспознанные.',
        type: [DataImportColumnReportRowDto],
    })
    columns: DataImportColumnReportRowDto[];
}
