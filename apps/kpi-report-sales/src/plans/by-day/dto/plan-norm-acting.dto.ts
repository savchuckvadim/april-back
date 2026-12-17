import { ApiProperty } from '@nestjs/swagger';
import {
    PLAN_INDICATOR_CODE_LIST,
    type PlanIndicatorCode,
} from '../../constants/plan-indicators.const';
import {
    PLAN_NORM_ACTING_SOURCES,
    type PlanNormActing,
    type PlanNormActingSource,
} from '../domain/plan-norm-acting.util';

/**
 * Какая норма действует у сотрудника по показателю на сегодня портала —
 * тем же правилом, что расчёт плана (из личной и общей действует начавшая
 * позже, при одной дате — личная).
 */
export class PlanNormActingDto implements PlanNormActing {
    @ApiProperty({
        description: 'Bitrix ID сотрудника.',
        type: Number,
        example: 25,
    })
    userId: number;

    @ApiProperty({
        description: 'Код планового показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'presentations_done',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description:
            'id действующей версии нормы из norms (личной этого сотрудника ' +
            'или «для всех»); null — нормы у сотрудника нет.',
        type: String,
        nullable: true,
        example: '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
    })
    normId: string | null;

    @ApiProperty({
        description:
            'Откуда норма: personal — своя личная (сегодня важнее общей — ' +
            '«исключение»), common — норма «для всех», none — нормы нет.',
        enum: PLAN_NORM_ACTING_SOURCES,
        example: 'common',
    })
    source: PlanNormActingSource;
}
