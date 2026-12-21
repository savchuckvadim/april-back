/**
 * Ответ GET admin/kpi-sheet/status. Классы повторяют доменные типы
 * (`implements`).
 */
import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_DAY_VIEW_STATUSES,
    type KpiDaySheetWriteMark,
    type KpiDayViewStatus,
} from '@lib/kpi-day-store';
import type {
    KpiSheetDayStatus,
    KpiSheetStatus,
    KpiSheetStatusSummary,
} from '../../types/kpi-sheet-admin.type';
import {
    KpiSheetAccountDto,
    KpiSheetSettingsViewDto,
} from './kpi-sheet-common.dto';

/** Итог последней удачной записи дня. */
export class KpiSheetWriteMarkDto implements KpiDaySheetWriteMark {
    @ApiProperty({
        description: 'Когда записали (ISO) — последняя успешная запись.',
        example: '2026-12-20T22:30:12.000Z',
        type: String,
    })
    at: string;

    @ApiProperty({
        description: 'Строк дня обновлено (ключ уже был на листе).',
        example: 18,
        type: Number,
    })
    updated: number;

    @ApiProperty({
        description: 'Строк дня дописано.',
        example: 2,
        type: Number,
    })
    appended: number;

    @ApiProperty({
        description: 'Сколько заняла запись (все дни операции), мс.',
        example: 4200,
        type: Number,
    })
    ms: number;

    @ApiProperty({
        description: 'Запросов к Google за операцию.',
        example: 4,
        type: Number,
    })
    requests: number;

    @ApiProperty({
        description: 'Запросы шли через исходящий прокси.',
        example: false,
        type: Boolean,
    })
    viaProxy: boolean;

    @ApiProperty({
        description:
            'ID таблицы, куда записан день (пусто — записан до того, как стали хранить).',
        example: '1-RJnPh7b2yBiu48mJUyBc-lYuFrVreBabQpsra5pkYQ',
        type: String,
    })
    spreadsheetId: string;

    @ApiProperty({
        description: 'Лист, куда записан день.',
        example: 'April: данные',
        type: String,
    })
    tabName: string;
}

export class KpiSheetDayStatusDto implements KpiSheetDayStatus {
    @ApiProperty({
        description: 'День YYYY-MM-DD (местный день портала).',
        example: '2026-12-20',
        type: String,
    })
    day: string;

    @ApiProperty({
        description:
            'ok — записан; error — последняя запись не прошла; missing — в текущую таблицу не писался.',
        example: 'ok',
        type: String,
        enum: KPI_DAY_VIEW_STATUSES,
    })
    status: KpiDayViewStatus;

    @ApiProperty({
        description:
            'Строк «менеджер» за день на текущем листе (после последней успешной записи).',
        example: 20,
        type: Number,
    })
    rowsCount: number;

    @ApiProperty({
        description: 'Последняя успешная запись (ISO); удачной не было — null.',
        example: '2026-12-20T22:30:12.000Z',
        type: String,
        nullable: true,
    })
    syncedAt: string | null;

    @ApiProperty({
        description:
            'Последняя попытка записи (ISO), удачная или нет; не писался — null.',
        example: '2026-12-20T22:30:12.000Z',
        type: String,
        nullable: true,
    })
    attemptedAt: string | null;

    @ApiProperty({
        description: 'Почему не записан (по-русски); нет ошибки — null.',
        example: null,
        type: String,
        nullable: true,
    })
    error: string | null;

    @ApiProperty({
        description:
            'Пометка: день записан в другой файл или лист, чем указан сейчас; нет — null.',
        example: null,
        type: String,
        nullable: true,
    })
    note: string | null;

    @ApiProperty({
        description:
            'Итог последней успешной записи: куда, обновлено, дописано, мс, запросы; нет — null.',
        type: KpiSheetWriteMarkDto,
        nullable: true,
    })
    write: KpiSheetWriteMarkDto | null;
}

export class KpiSheetStatusSummaryDto implements KpiSheetStatusSummary {
    @ApiProperty({ description: 'Дней записано.', example: 18, type: Number })
    ok: number;

    @ApiProperty({
        description: 'Дней с ошибкой записи.',
        example: 1,
        type: Number,
    })
    error: number;

    @ApiProperty({ description: 'Дней без записи.', example: 2, type: Number })
    missing: number;

    @ApiProperty({
        description: 'Строк на листе за дни периода.',
        example: 360,
        type: Number,
    })
    rows: number;
}

/** Ответ GET admin/kpi-sheet/status. */
export class KpiSheetStatusResponseDto
    extends KpiSheetAccountDto
    implements KpiSheetStatus
{
    @ApiProperty({
        description: 'Домен портала.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Первый день периода.',
        example: '2026-12-01',
        type: String,
    })
    from: string;

    @ApiProperty({
        description: 'Последний день периода.',
        example: '2026-12-21',
        type: String,
    })
    to: string;

    @ApiProperty({
        description: 'Разобранные настройки портала.',
        type: KpiSheetSettingsViewDto,
    })
    settings: KpiSheetSettingsViewDto;

    @ApiProperty({
        description:
            'Хранилище показателей по дням наполняется (числа — только оттуда).',
        example: true,
        type: Boolean,
    })
    storeEnabled: boolean;

    @ApiProperty({
        description: 'Планы по дням включены (колонки планов).',
        example: true,
        type: Boolean,
    })
    plansByDay: boolean;

    @ApiProperty({
        description: 'Сводка по дням периода.',
        type: KpiSheetStatusSummaryDto,
    })
    summary: KpiSheetStatusSummaryDto;

    @ApiProperty({
        description: 'Дни периода по порядку.',
        type: [KpiSheetDayStatusDto],
    })
    days: KpiSheetDayStatusDto[];
}
