import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsIn,
    IsNumber,
    IsOptional,
    Max,
    Min,
    ValidateNested,
} from 'class-validator';
import {
    FIRST_LOAD_SECONDS_MAX,
    FIRST_LOAD_STAGES_MAX,
    FIRST_LOAD_VALUES,
} from '../first-load.const';

/** Когда пройдена стадия загрузки. */
export class FirstLoadStageDto {
    @ApiProperty({
        description:
            'Стадия загрузки, которая пройдена к этому моменту. Незнакомая ' +
            'стадия учитывается как other.',
        type: String,
        enum: FIRST_LOAD_VALUES.stage,
        example: 'session-ready',
    })
    @IsIn(FIRST_LOAD_VALUES.stage)
    stage: string;

    @ApiProperty({
        description:
            'Секунды от открытия страницы до конца стадии. Больше 600 — ' +
            'считается как 600; не число или меньше нуля — стадия ' +
            'отбрасывается.',
        type: Number,
        minimum: 0,
        maximum: FIRST_LOAD_SECONDS_MAX,
        example: 2.35,
    })
    @IsNumber()
    @Min(0)
    @Max(FIRST_LOAD_SECONDS_MAX)
    seconds: number;
}

/**
 * Один замер «от открытия до первых цифр». Личного здесь нет: портал сервер
 * узнаёт из токена сессии, сотрудника, период и адрес страницы не передают.
 *
 * Тело приводит к этому виду `readFirstLoadReport`, а не общий
 * ValidationPipe: тот ответил бы 400 на незнакомое значение и терял бы
 * замеры при рассинхроне версий фронта и бэка.
 */
export class FirstLoadReportDto {
    @ApiProperty({
        description: 'Приложение фронта, которое открыли.',
        type: String,
        enum: FIRST_LOAD_VALUES.front,
        example: 'kpi-sales',
    })
    @IsIn(FIRST_LOAD_VALUES.front)
    front: string;

    @ApiProperty({
        description:
            'Экран, на котором ждали цифры: вкладка отчёта (kpi-sales: all, ' +
            'events, callings, merged, digest, finance, ai) или экран входа ' +
            '(konstructor: start, variants, document, catalog-failed). Экран ' +
            'чужого приложения или незнакомый — other.',
        type: String,
        enum: FIRST_LOAD_VALUES.page,
        example: 'digest',
    })
    @IsIn(FIRST_LOAD_VALUES.page)
    page: string;

    @ApiProperty({
        description:
            'Чем кончилось открытие: shown — цифры показаны, error — ошибка, ' +
            'abandoned — ушли или не дождались.',
        type: String,
        enum: FIRST_LOAD_VALUES.result,
        example: 'shown',
    })
    @IsIn(FIRST_LOAD_VALUES.result)
    result: string;

    @ApiProperty({
        description:
            'Как пришли цифры: ready — сразу ответом, ws — по сокету, poll — ' +
            'опросом очереди, none — не определено. Учитывается только при ' +
            'result = shown.',
        type: String,
        enum: FIRST_LOAD_VALUES.delivery,
        example: 'ws',
    })
    @IsIn(FIRST_LOAD_VALUES.delivery)
    delivery: string;

    @ApiProperty({
        description:
            'Откуда цифры: server — ответ сервера, snapshot — снимок ' +
            'прошлого раза из браузера, none — не определено. Учитывается ' +
            'только при result = shown.',
        type: String,
        enum: FIRST_LOAD_VALUES.source,
        example: 'server',
    })
    @IsIn(FIRST_LOAD_VALUES.source)
    source: string;

    @ApiPropertyOptional({
        description:
            'Вкладка, пока приложение грузилось: visible — всё время перед ' +
            'глазами, hidden — хоть миг была в фоне (браузер такую вкладку ' +
            'придерживает). Не прислано — none.',
        type: String,
        enum: FIRST_LOAD_VALUES.tab,
        example: 'visible',
    })
    @IsOptional()
    @IsIn(FIRST_LOAD_VALUES.tab)
    tab: string;

    @ApiPropertyOptional({
        description:
            'Секунды от открытия страницы до результата. Больше 600 — ' +
            'считается как 600. Нет, не число или меньше нуля — открытие ' +
            'посчитано, но без времени.',
        type: Number,
        minimum: 0,
        maximum: FIRST_LOAD_SECONDS_MAX,
        example: 12.4,
    })
    @IsOptional()
    @IsNumber()
    @Min(0)
    @Max(FIRST_LOAD_SECONDS_MAX)
    seconds?: number;

    @ApiProperty({
        description:
            'Пройденные стадии с моментом от открытия страницы — видно, из ' +
            'чего сложилось ожидание. Не больше 20, повтор стадии ' +
            'отбрасывается.',
        type: [FirstLoadStageDto],
    })
    @IsArray()
    @ArrayMaxSize(FIRST_LOAD_STAGES_MAX)
    @ValidateNested({ each: true })
    @Type(() => FirstLoadStageDto)
    stages: FirstLoadStageDto[];
}
