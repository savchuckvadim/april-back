import { ApiProperty } from '@nestjs/swagger';
import { IsUUID } from 'class-validator';
import {
    PLAN_INDICATOR_CODE_LIST,
    PLAN_UNITS,
    type PlanIndicatorCode,
    type PlanUnit,
} from '../../constants/plan-indicators.const';
import {
    PLAN_NORM_PERIOD_UNITS,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';
import {
    PLAN_NORM_STATUSES,
    type PlanNormStatus,
} from '../domain/plan-norm-status.util';
import { PlanEditorRequestDto } from './plan-days-common.dto';
import { PlanNormActingDto } from './plan-norm-acting.dto';

/** Версия нормы плана (строка kpi_plan_norms). */
export class PlanNormDto {
    @ApiProperty({
        description:
            'Идентификатор версии нормы (UUID) — для удаления будущей.',
        type: String,
        example: '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
    })
    id: string;

    @ApiProperty({
        description:
            'Bitrix ID сотрудника, чья это норма; null — норма «для всех» ' +
            '(действует, если начала действовать позже личной или личной ' +
            'нет; при одной дате начала важнее личная).',
        type: Number,
        nullable: true,
        example: 25,
    })
    userId: number | null;

    @ApiProperty({
        description: 'Код планового показателя (каталог планов).',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'presentations_done',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description:
            'Срок нормы: day — на рабочий день как есть; week, month, ' +
            'quarter, year — значение делится на рабочие дни недели (пн–вс), ' +
            'месяца, квартала или года по графику портала.',
        enum: PLAN_NORM_PERIOD_UNITS,
        example: 'month',
    })
    periodUnit: PlanNormPeriodUnit;

    @ApiProperty({
        description: 'Значение нормы на срок (не меньше нуля, два знака).',
        type: Number,
        example: 40,
    })
    value: number;

    @ApiProperty({
        description:
            'С какого дня действует версия (YYYY-MM-DD, местный день ' +
            'портала); 2000-01-01 — «действует всегда» (перенос из полей ' +
            'пользователя).',
        type: String,
        example: '2026-12-01',
    })
    validFrom: string;

    @ApiProperty({
        description:
            'Состояние на сегодня портала: active — действует, overridden — ' +
            'личная версия перекрыта общей нормой того же показателя, ' +
            'начавшей действовать позже неё (не позже сегодня; при одной ' +
            'дате начала важнее личная), superseded — заменена более ' +
            'поздней версией того же адресата (история), future — ещё не ' +
            'началась (её можно удалить). Общая норма, которую у кого-то ' +
            'перекрывает личная, остаётся active — она адресована всем.',
        enum: PLAN_NORM_STATUSES,
        example: 'active',
    })
    status: PlanNormStatus;

    @ApiProperty({
        description:
            'Для состояния overridden — с какого дня (YYYY-MM-DD) действует ' +
            'общая норма, которая перекрывает эту личную версию сегодня; ' +
            'для остальных состояний — null.',
        type: String,
        nullable: true,
        required: false,
        example: '2026-12-17',
    })
    overriddenFrom?: string | null;

    @ApiProperty({
        description:
            'Bitrix ID того, кто создал версию; null — не указан или перенос.',
        type: Number,
        nullable: true,
        example: 1,
    })
    createdBy: number | null;

    @ApiProperty({
        description: 'Когда версия создана (ISO 8601); null — неизвестно.',
        type: String,
        nullable: true,
        example: '2026-12-15T09:30:00.000Z',
    })
    createdAt: string | null;
}

/** Показатель каталога для экрана норм. */
export class PlanNormIndicatorDto {
    @ApiProperty({
        description: 'Код показателя.',
        enum: PLAN_INDICATOR_CODE_LIST,
        example: 'sales_count',
    })
    code: PlanIndicatorCode;

    @ApiProperty({
        description: 'Название по умолчанию.',
        type: String,
        example: 'Продажи (шт)',
    })
    defaultName: string;

    @ApiProperty({
        description: 'Единица измерения для форматирования.',
        enum: PLAN_UNITS,
        example: 'count',
    })
    unit: PlanUnit;

    @ApiProperty({
        description:
            'План не зависит от отсутствий: доля дня («не был», «полдня») ' +
            'его не уменьшает (продажи, суммы, аванс).',
        type: Boolean,
        example: true,
    })
    absenceIndependent: boolean;
}

export class PlanNormsListResponseDto {
    @ApiProperty({
        description:
            'Включены ли на портале планы по дням (report_plans_by_day). ' +
            'Выключены — список пуст, планы ведутся в полях пользователя.',
        type: Boolean,
        example: true,
    })
    enabled: boolean;

    @ApiProperty({
        description: 'Сегодня по местному времени портала (YYYY-MM-DD).',
        type: String,
        example: '2026-12-15',
    })
    today: string;

    @ApiProperty({
        description:
            'Все версии норм портала (история): по показателю, адресату и ' +
            'дате начала.',
        type: [PlanNormDto],
    })
    norms: PlanNormDto[];

    @ApiProperty({
        description:
            'Что действует сегодня (портала): по каждому показателю, у ' +
            'которого есть хоть одна версия нормы, — у каждого сотрудника ' +
            'отделов продаж в периметре (как строки календаря; структура не ' +
            'прочиталась — у тех, у кого есть личные нормы): id действующей ' +
            'версии и откуда она — личная, «для всех» или нормы нет. Тем же ' +
            'правилом, что расчёт плана. Выключено — пусто.',
        type: [PlanNormActingDto],
    })
    acting: PlanNormActingDto[];

    @ApiProperty({
        description:
            'Каталог плановых показателей с пометкой «не зависит от отсутствий».',
        type: [PlanNormIndicatorDto],
    })
    catalog: PlanNormIndicatorDto[];
}

export class PlanNormDeleteRequestDto extends PlanEditorRequestDto {
    @ApiProperty({
        description: 'Идентификатор будущей версии нормы.',
        type: String,
        example: '0b9f6c1e-3f7a-4c1d-9a55-1d2c3b4a5e6f',
    })
    @IsUUID()
    id: string;
}

export class PlanNormDeleteResponseDto {
    @ApiProperty({ description: 'Удалённая версия нормы.', type: PlanNormDto })
    norm: PlanNormDto;

    @ApiProperty({
        description:
            'Поставлено ли в очередь зеркало плана по нормам в поля ' +
            'пользователя (план текущего месяца, квартала или года; норма ' +
            'начинается не позже конца текущего года); false — не нужно или ' +
            'постановка не удалась (причина в журнале, догонит ночное ' +
            'зеркало).',
        type: Boolean,
        example: true,
    })
    mirrorQueued: boolean;
}
