import { Type } from 'class-transformer';
import {
    ValidateNested,
    IsNumber,
    IsBoolean,
    IsObject,
    IsOptional,
    IsString,
} from 'class-validator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';

export class PresentationCountDto {
    @ApiProperty({
        description: 'Количество презентаций, привязанных к компании.',
        type: Number,
        example: 2,
    })
    @IsNumber()
    company: number;

    @ApiProperty({
        description: 'Количество презентаций, привязанных к смарт-процессу.',
        type: Number,
        example: 1,
    })
    @IsNumber()
    smart: number;

    @ApiProperty({
        description: 'Количество презентаций, привязанных к сделке.',
        type: Number,
        example: 3,
    })
    @IsNumber()
    deal: number;
}

/**
 * Ответы анкеты после презентации — «Отчёт о презентации» из восьми пунктов
 * (с 02.12.2026) и прежний состав «5К/Хвост» — ВМЕСТЕ С ОТЧЁТОМ.
 *
 * Опросник после презентации — такой же ответ при отчёте, как и портальные
 * анкеты смартов (`questionnaireAnswers`), поэтому и едет он так же: в
 * payload. Значения раскладывает основной поток — в лид, сделки и компанию
 * тем же батчем, что и сам отчёт; смарты и презентационные сделки берут их
 * ОТСЮДА, а не перечитывают сущности. Это снимает целый класс ловушек:
 * «анкету отправили после отчёта — снимок пуст», «во встройке в сделку
 * лида нет — зеркало читает пустоту», «три писателя одного значения
 * разъехались».
 *
 * Формы и семантика — ТЕ ЖЕ, что у `values` легаси-ручки
 * `/event-sales/presentation-survey` (`PresentationSurveyValuesDto`): один
 * смысл — один формат. Ключи вне жёсткого серверного whitelist
 * (`shared/presentation-survey`) молча отбрасываются, значения длиннее
 * лимита обрезаются.
 */
export class PresentationSurveyAnswersDto {
    @ApiPropertyOptional({
        description:
            'Сводный «Хвост» (op_presentation_xvost). Не прислан, а ответы ' +
            'в `talk` есть — сервер собирает его сам из восьми пунктов ' +
            'отчёта о презентации. Длиннее 10000 символов — обрезается.',
        type: String,
        example: 'О ЧЁМ ДОГОВОРИЛИСЬ: Созвониться в пятницу',
    })
    @IsOptional()
    @IsString()
    xvost?: string;

    @ApiPropertyOptional({
        description:
            'Сводка «Пять К» одним текстом (op_presentation_5k). Не ' +
            'прислана, а ответы в `fiveK` есть — сервер собирает её сам. ' +
            'Длиннее 10000 символов — обрезается.',
        type: String,
        example: 'КОНКУРЕНТ: Консультант, договор до марта',
    })
    @IsOptional()
    @IsString()
    fiveKSummary?: string;

    @ApiPropertyOptional({
        description:
            'Ответы «5К»: ключ — код поля (op_5k_competitor — пункт отчёта ' +
            '«С какой системой работает»; op_5k_client, op_5k_company, ' +
            'op_5k_colleagues, op_5k_criteria — прежний состав, их шлют ' +
            'старые сборки), значение — ответ менеджера. Ключи вне этого ' +
            'списка молча отбрасываются. Пишутся в лид и сделки ' +
            '(контекстную/базовую и презентационные).',
        type: Object,
        example: {
            op_5k_competitor: 'Консультант, договор до марта, 12 000 в месяц',
        },
    })
    @IsOptional()
    @IsObject()
    fiveK?: Record<string, string>;

    @ApiPropertyOptional({
        description:
            'Пункты отчёта о презентации: ключ — код поля ' +
            '(op_pres_interlocutor_post — должность собеседника; ' +
            'op_xvost_desire, op_xvost_offered, op_xvost_price_reaction, ' +
            'op_xvost_decision_process, op_xvost_decision_way — блоки ' +
            '«Хвоста»; op_pres_company_plan — планы по компании), значение ' +
            '— ответ менеджера. Тот же whitelist и те же цели записи, что у ' +
            '«5К».',
        type: Object,
        example: {
            op_pres_interlocutor_post: 'Главный бухгалтер',
            op_xvost_desire: 'Хочу — что понравилось: судебная практика',
            op_pres_company_plan: 'Отправить КП, созвониться в пятницу',
        },
    })
    @IsOptional()
    @IsObject()
    talk?: Record<string, string>;
}

export class PresentationDto {
    @ApiProperty({
        description: 'Счётчики презентаций по типам привязки.',
        type: PresentationCountDto,
    })
    @ValidateNested()
    @Type(() => PresentationCountDto)
    count: PresentationCountDto;

    @ApiProperty({
        description: 'Признак того, что презентация была проведена.',
        type: Boolean,
        example: true,
    })
    @IsBoolean()
    isPresentationDone: boolean;

    @ApiProperty({
        description: 'Признак внеплановой (незапланированной) презентации.',
        type: Boolean,
        example: false,
    })
    @IsBoolean()
    isUnplannedPresentation: boolean;

    @ApiPropertyOptional({
        description:
            'Ответы анкеты «5К/Хвост» после презентации. Поле НЕ прислано ' +
            '— прежнее поведение: старые сборки фрейма шлют анкету ' +
            'отдельным запросом в легаси-ручку ' +
            '`/event-sales/presentation-survey`, и поток ведёт себя ровно ' +
            'как раньше (ни одной новой команды).',
        type: PresentationSurveyAnswersDto,
    })
    @IsOptional()
    @IsObject()
    @ValidateNested()
    @Type(() => PresentationSurveyAnswersDto)
    survey?: PresentationSurveyAnswersDto;
}
