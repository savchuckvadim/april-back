/**
 * Ответ ручки состояния хранилища показателей по дням. Классы повторяют
 * результат `KpiDayStoreStatusService` — расхождение формы ловит
 * компилятор через `implements`.
 */
import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_DAY_VIEW_STATUSES,
    type KpiDayViewStatus,
} from '../../constants/kpi-day-store.const';
import type {
    KpiDayStoreDayStatus,
    KpiDayStoreSourceStatus,
    KpiDayStoreStatus,
    KpiDayStoreStatusSummary,
} from '../../types/kpi-day-store-admin.type';
import type { KpiDayCheckResult } from '../../types/kpi-day-sync.type';

/** Итог сверки старого и нового счёта отчёта за день. */
export class KpiDayStoreCheckDto implements KpiDayCheckResult {
    @ApiProperty({
        description: 'Когда сверяли (ISO).',
        example: '2026-12-15T06:12:00.000Z',
        type: String,
    })
    checkedAt: string;

    @ApiProperty({
        description: 'Первый день периода отчёта, который сверяли.',
        example: '2026-12-14',
        type: String,
    })
    from: string;

    @ApiProperty({
        description: 'Последний день периода отчёта, который сверяли.',
        example: '2026-12-14',
        type: String,
    })
    to: string;

    @ApiProperty({
        description:
            'Сколько пар «сотрудник × колонка» совпало у отчёта из Битрикса ' +
            'и счёта из хранилища (колонка «Просрочено (задачи)» не сверяется).',
        example: 412,
        type: Number,
    })
    matched: number;

    @ApiProperty({
        description:
            'Из совпавших — ненулевых: совпадение нулей мало что доказывает.',
        example: 380,
        type: Number,
    })
    matchedNonZero: number;

    @ApiProperty({
        description: 'Сколько пар «сотрудник × колонка» разошлось.',
        example: 0,
        type: Number,
    })
    mismatched: number;

    @ApiProperty({
        description:
            'Сколько пар не сравнивалось: посчитаны старым отчётом по неполной ' +
            'выборке или «К исполнению» без загруженной истории за 90 дней.',
        example: 0,
        type: Number,
    })
    skipped: number;

    @ApiProperty({
        description: 'Пояснения к пропускам строками.',
        example: [],
        type: [String],
    })
    notes: string[];

    @ApiProperty({
        description:
            'Первые расхождения строками «сотрудник <id> колонка: Битрикс → ' +
            'хранилище» — с них начинать разбор. Сотрудник — id в Битриксе, без имени.',
        example: ['сотрудник 7 call_done: 12 → 11'],
        type: [String],
    })
    sample: string[];
}

/** Состояние одного дня. */
export class KpiDayStoreDayStatusDto implements KpiDayStoreDayStatus {
    @ApiProperty({
        description: 'День YYYY-MM-DD по местному времени портала.',
        example: '2026-12-14',
        type: String,
    })
    day: string;

    @ApiProperty({
        description:
            'ok — день загружен целиком; error — загрузка упала или выгрузка ' +
            'обрезана (неполный день не записывается); missing — день ещё не ' +
            'загружался.',
        example: 'ok',
        type: String,
        enum: KPI_DAY_VIEW_STATUSES,
    })
    status: KpiDayViewStatus;

    @ApiProperty({
        description:
            'Сколько записей списка «ОП KPI» за день лежит в хранилище.',
        example: 845,
        type: Number,
    })
    rowsCount: number;

    @ApiProperty({
        description:
            'Когда день загружали последний раз (ISO); не загружался — null.',
        example: '2026-12-15T02:31:10.000Z',
        type: String,
        nullable: true,
    })
    syncedAt: string | null;

    @ApiProperty({
        description:
            'День закрыт: он старше вчерашнего и перечитан ночной задачей — ' +
            'дальше его меняет только перечитка из админки.',
        example: true,
        type: Boolean,
    })
    closed: boolean;

    @ApiProperty({
        description: 'Когда день закрыт (ISO); не закрыт — null.',
        example: '2026-12-16T02:31:12.000Z',
        type: String,
        nullable: true,
    })
    closedAt: string | null;

    @ApiProperty({
        description: 'Текст ошибки последней загрузки; без ошибки — null.',
        example: null,
        type: String,
        nullable: true,
    })
    error: string | null;

    @ApiProperty({
        description:
            'Итог сверки отчёта ровно за этот день (пишется, когда отчёт за ' +
            'один день открывают на портале с режимом сверки); не сверяли — null.',
        type: KpiDayStoreCheckDto,
        nullable: true,
    })
    check: KpiDayStoreCheckDto | null;
}

/** Сводка по диапазону. */
export class KpiDayStoreStatusSummaryDto implements KpiDayStoreStatusSummary {
    @ApiProperty({
        description: 'Дней загружено целиком.',
        example: 14,
        type: Number,
    })
    ok: number;

    @ApiProperty({
        description: 'Дней с ошибкой загрузки.',
        example: 0,
        type: Number,
    })
    error: number;

    @ApiProperty({
        description: 'Дней, которые ещё не загружались.',
        example: 0,
        type: Number,
    })
    missing: number;

    @ApiProperty({ description: 'Дней закрыто.', example: 12, type: Number })
    closed: number;

    @ApiProperty({
        description: 'Записей хранилища за дни диапазона (сумма по дням).',
        example: 11830,
        type: Number,
    })
    rows: number;
}

/** Дни одного источника: сводка и каждый день диапазона. */
export class KpiDayStoreSourceStatusDto implements KpiDayStoreSourceStatus {
    @ApiProperty({
        description: 'Сводка по дням диапазона.',
        type: KpiDayStoreStatusSummaryDto,
    })
    summary: KpiDayStoreStatusSummaryDto;

    @ApiProperty({
        description:
            'Каждый день диапазона по порядку, в т. ч. не загружавшиеся.',
        type: [KpiDayStoreDayStatusDto],
    })
    days: KpiDayStoreDayStatusDto[];
}

/** Ответ GET admin/kpi-day-store/status. */
export class KpiDayStoreStatusResponseDto implements KpiDayStoreStatus {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Первый день диапазона.',
        example: '2026-12-01',
        type: String,
    })
    from: string;

    @ApiProperty({
        description: 'Последний день диапазона.',
        example: '2026-12-14',
        type: String,
    })
    to: string;

    @ApiProperty({
        description: 'Сводка по дням диапазона.',
        type: KpiDayStoreStatusSummaryDto,
    })
    summary: KpiDayStoreStatusSummaryDto;

    @ApiProperty({
        description:
            'Каждый день диапазона по порядку, в т. ч. не загружавшиеся.',
        type: [KpiDayStoreDayStatusDto],
    })
    days: KpiDayStoreDayStatusDto[];

    @ApiProperty({
        description:
            'Телефония по часам (звонки): те же дни, число строк дня — звонков за день; итога сверки у телефонии нет.',
        type: KpiDayStoreSourceStatusDto,
    })
    calls: KpiDayStoreSourceStatusDto;
}
