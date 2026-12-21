import {
    ArrayMaxSize,
    IsArray,
    IsNumber,
    IsObject,
    IsOptional,
    IsString,
    Min,
} from 'class-validator';
import { ApiPropertyOptional } from '@nestjs/swagger';
import { IBXDeal } from 'src/modules/bitrix';
import { EVENT_TAG_LIMITS } from '@lib/portal-lib/store/app-settings/lib/event-tags.const';

export class SaleDto {
    @ApiPropertyOptional({
        description:
            'Сделка-связка «продажа ↔ презентация» (`IBXDeal`). ' +
            '`null`, если связанной сделки нет. Структура соответствует сделке Bitrix.',
        type: Object,
        nullable: true,
    })
    @IsOptional()
    @IsObject()
    relationSalePresDeal?: IBXDeal | null;

    @ApiPropertyOptional({
        description:
            'Сумма продажи — уходит в штатное поле OPPORTUNITY основной ' +
            'сделки (+ IS_MANUAL_OPPORTUNITY=Y, чтобы Bitrix не пересчитал ' +
            'её из товарных позиций). Обязательна при включённом ' +
            'чек-листе продажи (checklist_sale_enabled).',
        type: Number,
        example: 150000,
    })
    @IsOptional()
    @IsNumber()
    @Min(0)
    opportunity?: number;

    @ApiPropertyOptional({
        description:
            'Дата первой оплаты (`YYYY-MM-DD`) — пишется в pbx-поле сделки ' +
            '`first_pay_date` (konstructor-реестр); поле не установлено на ' +
            'портале — значение молча пропускается.',
        type: String,
        example: '2026-09-01',
    })
    @IsOptional()
    @IsString()
    firstPayDate?: string;

    @ApiPropertyOptional({
        description:
            'Источники продажи, выбранные менеджером (решение владельца ' +
            '21.12.2026): коды признаков каталога «Признаки событий» с ' +
            'типом «sale» — один или несколько. Пишутся только в запись ' +
            '«Продажа» (в порядке каталога) и в поле основной сделки ' +
            '«ОП Источник продажи»; коды вне каталога и не-источники сервер ' +
            'отбрасывает. Отдельно от report.tags: признак с двумя ролями ' +
            '(«Юрфорум» — и признак презентации, и источник) в report.tags ' +
            'значит признак события, здесь — источник продажи. Не прислано — ' +
            'источников нет.',
        type: [String],
        example: ['law_forum', 'sale_src_xo'],
        maxItems: EVENT_TAG_LIMITS.entries,
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(EVENT_TAG_LIMITS.entries)
    @IsString({ each: true })
    sources?: string[];
}
