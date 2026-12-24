import { ApiProperty } from '@nestjs/swagger';
import {
    ArrayMaxSize,
    IsArray,
    IsIn,
    IsInt,
    IsNotEmpty,
    IsString,
    Matches,
    Min,
} from 'class-validator';
import { EVENT_TAG_LIMITS } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';
import { KPI_RECORD_LISTS, type KpiRecordList } from '../kpi-record-tags.const';

/** Цифровой id пользователя Битрикса — сверяется с сессией портала. */
const DIGITS_ID = /^\d+$/;

/** Какую запись правят: портал, кто правит, список и элемент. */
export class KpiRecordTagsTargetDto {
    @ApiProperty({
        description:
            'Домен портала Битрикс24. Должен совпадать с доменом сессии ' +
            'портала (Bearer-токен).',
        type: String,
        example: 'alfacentr.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiProperty({
        description:
            'ID пользователя Битрикс24, который правит признаки. Должен ' +
            'совпадать с пользователем сессии: по нему проверяются права ' +
            '(свои записи — 3 дня, руководитель — записи подчинённых всегда, ' +
            'суперпользователь — все) и ведётся журнал правок.',
        type: String,
        example: '447',
    })
    @IsString()
    @Matches(DIGITS_ID, { message: 'requesterUserId — цифры id пользователя' })
    requesterUserId: string;

    @ApiProperty({
        description:
            'Из какого списка открыта запись: history — строка «ОП История» ' +
            '(вкладка «История» в «Звонках»), kpi — запись «ОП KPI» (отчёт ' +
            'KPI). Пара в другом списке находится по коду элемента.',
        type: String,
        enum: KPI_RECORD_LISTS,
        example: 'history',
    })
    @IsString()
    @IsIn(KPI_RECORD_LISTS as unknown as string[])
    list: KpiRecordList;

    @ApiProperty({
        description: 'ID элемента выбранного списка в Битрикс24.',
        type: Number,
        example: 812345,
        minimum: 1,
    })
    @IsInt()
    @Min(1)
    elementId: number;
}

/** Сохранение признаков записи. */
export class KpiRecordTagsSaveDto extends KpiRecordTagsTargetDto {
    @ApiProperty({
        description:
            'Отмеченные коды из вариантов правки (options): признаки события ' +
            'и — у записи «Продажа» — источники продажи (один или ' +
            'несколько; при обязательном — хотя бы один). Коды, ' +
            'которых нет среди вариантов, сервер не пишет; автоматические ' +
            'признаки («Взят в работу», «На решение») и коды вне каталога ' +
            'сохраняются как были. Пусто — снять все признаки правки.',
        type: [String],
        example: ['law_forum', 'sale_src_xo'],
        maxItems: EVENT_TAG_LIMITS.entries,
    })
    @IsArray()
    @ArrayMaxSize(EVENT_TAG_LIMITS.entries)
    @IsString({ each: true })
    tags: string[];

    @ApiProperty({
        description:
            'Какие варианты были отмечены, когда форма открылась (checked из ' +
            'options). Запись сейчас не совпадает ни с ними, ни с tags этого ' +
            'запроса — 409: признаки изменил кто-то другой, форму нужно ' +
            'открыть заново. Повтор ТОГО ЖЕ запроса после частичной записи ' +
            '(KPI уже с новыми tags) принимается — expectedTags менять не ' +
            'нужно.',
        type: [String],
        example: ['law_forum'],
        maxItems: EVENT_TAG_LIMITS.entries,
    })
    @IsArray()
    @ArrayMaxSize(EVENT_TAG_LIMITS.entries)
    @IsString({ each: true })
    expectedTags: string[];
}
