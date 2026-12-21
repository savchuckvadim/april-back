import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_RECORD_LISTS,
    KPI_RECORD_TAG_OPTION_GROUPS,
    KPI_RECORD_TAGS_ROLES,
    type KpiRecordList,
    type KpiRecordTagOptionGroup,
    type KpiRecordTagsRole,
} from '../kpi-record-tags.const';

/** Признак с названием. */
export class KpiRecordTagDto {
    @ApiProperty({
        description: 'Код признака — так он лежит в записи.',
        type: String,
        example: 'taken_to_work',
    })
    code: string;

    @ApiProperty({
        description: 'Название признака для человека.',
        type: String,
        example: 'Взят в работу',
    })
    title: string;
}

/** Вариант правки: признак каталога, который можно отметить у записи. */
export class KpiRecordTagOptionDto extends KpiRecordTagDto {
    @ApiProperty({
        description: 'Отмечен ли вариант у записи сейчас.',
        type: Boolean,
        example: true,
    })
    checked: boolean;

    @ApiProperty({
        description:
            'Вид варианта: sale_source — источник продажи (только у записи ' +
            '«Продажа», признаки с типом «sale»; можно несколько, при ' +
            'обязательном — хотя бы один); null — обычный признак события. ' +
            'Признак с двумя ролями («Юрфорум») у презентации — обычный, у ' +
            '«Продажи» — источник.',
        type: String,
        enum: KPI_RECORD_TAG_OPTION_GROUPS,
        nullable: true,
        example: null,
    })
    group: KpiRecordTagOptionGroup | null;
}

/** Варианты правки признаков записи и право на неё. */
export class KpiRecordTagsOptionsResponseDto {
    @ApiProperty({
        description:
            'Можно ли менять признаки: есть право, запись — состоявшееся ' +
            'событие, на портале есть поле «Признаки события».',
        type: Boolean,
        example: true,
    })
    editable: boolean;

    @ApiProperty({
        description: 'Почему нельзя — текст для человека; null — можно.',
        type: String,
        nullable: true,
        example: null,
    })
    reason: string | null;

    @ApiProperty({
        description:
            'Кем правящий приходится записи: self — свой отчёт (3 дня), ' +
            'head — руководитель сотрудника, superuser — суперпользователь; ' +
            'null — права нет.',
        type: String,
        enum: KPI_RECORD_TAGS_ROLES,
        nullable: true,
        example: 'self',
    })
    role: KpiRecordTagsRole | null;

    @ApiProperty({
        description:
            'До какого момента правка открыта (ISO, только для своих записей ' +
            'сотрудника); null — без срока.',
        type: String,
        nullable: true,
        example: '2026-12-24T09:00:00.000Z',
    })
    editableUntil: string | null;

    @ApiProperty({
        description: 'ID записи «ОП KPI» события; null — не найдена.',
        type: Number,
        nullable: true,
        example: 812300,
    })
    kpiElementId: number | null;

    @ApiProperty({
        description: 'ID строки «ОП История» события; null — нет пары.',
        type: Number,
        nullable: true,
        example: 812301,
    })
    historyElementId: number | null;

    @ApiProperty({
        description:
            'Запись — финал «Продажа»: только у неё варианты источника продажи.',
        type: Boolean,
        example: false,
    })
    isSaleFinal: boolean;

    @ApiProperty({
        description:
            'Снять ПОСЛЕДНИЙ источник продажи нельзя: включена настройка ' +
            '«Обязательный «Источник продажи»» и у записи «Продажа» сейчас ' +
            'есть хотя бы один источник. Продажа без источника (старые ' +
            'продажи, постпродажа, ТМЦ) — false: сохраняется и без него.',
        type: Boolean,
        example: false,
    })
    saleSourceRequired: boolean;

    @ApiProperty({
        description:
            'Варианты правки: признаки каталога, подходящие типу события ' +
            'записи, и источники продажи у финала «Продажа»; порядок — ' +
            'каталога.',
        type: [KpiRecordTagOptionDto],
    })
    options: KpiRecordTagOptionDto[];

    @ApiProperty({
        description:
            'Автоматические признаки записи — показываются, не правятся ' +
            '(ставит сервер).',
        type: [KpiRecordTagDto],
    })
    autoTags: KpiRecordTagDto[];

    @ApiProperty({
        description:
            'Прочие коды записи, недоступные правке (удалены из каталога или ' +
            'не подходят типу события): сохраняются как есть.',
        type: [String],
        example: ['old_tag'],
    })
    keptTags: string[];
}

/** Итог записи одной строки списка. */
export class KpiRecordTagsRowResultDto {
    @ApiProperty({
        description: 'Список строки: kpi — «ОП KPI», history — «ОП История».',
        type: String,
        enum: KPI_RECORD_LISTS,
        example: 'kpi',
    })
    list: KpiRecordList;

    @ApiProperty({
        description:
            'ID элемента строки в Битрикс24; null — строку искали по коду ' +
            'или выборкой и не смогли прочитать (её id не известен).',
        type: Number,
        nullable: true,
        example: 812300,
    })
    elementId: number | null;

    @ApiProperty({
        description: 'Записана ли строка.',
        type: Boolean,
        example: true,
    })
    written: boolean;

    @ApiProperty({
        description: 'Ошибка Битрикса; null — записано.',
        type: String,
        nullable: true,
        example: null,
    })
    error: string | null;
}

/** Итог сохранения признаков. */
export class KpiRecordTagsSaveResponseDto {
    @ApiProperty({
        description: 'ID записи «ОП KPI».',
        type: Number,
        example: 812300,
    })
    kpiElementId: number;

    @ApiProperty({
        description: 'ID строки «ОП История»; null — пары нет.',
        type: Number,
        nullable: true,
        example: 812301,
    })
    historyElementId: number | null;

    @ApiProperty({
        description: 'ID копий уникальных презентаций, исправленных вместе.',
        type: [Number],
        example: [812302],
    })
    uniqElementIds: number[];

    @ApiProperty({
        description: 'Признаки записи KPI после правки (все коды).',
        type: [String],
        example: ['law_forum', 'taken_to_work'],
    })
    tags: string[];

    @ApiProperty({
        description: 'Строки по каждому списку: записана ли.',
        type: [KpiRecordTagsRowResultDto],
    })
    rows: KpiRecordTagsRowResultDto[];

    @ApiProperty({
        description: 'Сколько строк хранилища показателей обновлено сразу.',
        type: Number,
        example: 1,
    })
    storeUpdated: number;

    @ApiProperty({
        description:
            'ID основной сделки, в которой обновлён источник продажи; null — ' +
            'источник не менялся, сделка или поле не найдены.',
        type: Number,
        nullable: true,
        example: 105819,
    })
    saleSourceDealId: number | null;

    @ApiProperty({
        description:
            'Подсказка для человека, одной строкой: не все строки записаны ' +
            'или не прочитались («сохраните ещё раз»), источник в сделке не ' +
            'обновлён, «в отчёте за ноябрь 2026 изменение будет видно после ' +
            '«Пересчитать»»; null — подсказки нет. Повтор того же запроса ' +
            'после частичной записи принимается без 409.',
        type: String,
        nullable: true,
        example: null,
    })
    notice: string | null;
}
