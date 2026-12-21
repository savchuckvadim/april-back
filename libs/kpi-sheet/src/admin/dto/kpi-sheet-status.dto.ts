/**
 * Ответы GET admin/kpi-sheet/status и list. Классы повторяют доменные
 * типы (`implements`).
 */
import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_DAY_VIEW_STATUSES,
    type KpiDaySheetWriteMark,
    type KpiDayViewStatus,
} from '@lib/kpi-day-store';
import type {
    KpiSheetAccountView,
    KpiSheetDayStatus,
    KpiSheetLastError,
    KpiSheetPortalItem,
    KpiSheetPortalList,
    KpiSheetSettingsView,
    KpiSheetStatus,
    KpiSheetStatusSummary,
} from '../../types/kpi-sheet-admin.type';

const EMAIL = 'april-bitrix@april-kpi-report.iam.gserviceaccount.com';
const SHEET_ID = '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789';

/** Ключ и маршрут — общая часть ответов. */
export class KpiSheetAccountDto implements KpiSheetAccountView {
    @ApiProperty({
        description:
            'Файл ключа служебной учётной записи Google есть на сервере.',
        example: true,
        type: Boolean,
    })
    keyPresent: boolean;

    @ApiProperty({
        description:
            'Адрес служебной учётной записи: ему клиент выдаёт права ' +
            '«Редактор» на файл; ключа нет — null.',
        example: EMAIL,
        type: String,
        nullable: true,
    })
    serviceAccountEmail: string | null;

    @ApiProperty({
        description: 'Ключ есть, но не читается — почему; иначе null.',
        example: null,
        type: String,
        nullable: true,
    })
    keyProblem: string | null;

    @ApiProperty({
        description:
            'Запросы к Google пойдут через исходящий прокси (хост в его ' +
            'списке в настройках вендора); иначе напрямую.',
        example: false,
        type: Boolean,
    })
    viaProxy: boolean;
}

export class KpiSheetSettingsViewDto implements KpiSheetSettingsView {
    @ApiProperty({
        description: 'Ночная запись включена.',
        example: true,
        type: Boolean,
    })
    enabled: boolean;

    @ApiProperty({
        description: 'Значение настройки ссылки как есть.',
        example: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
        type: String,
    })
    spreadsheetRaw: string;

    @ApiProperty({
        description:
            'ID таблицы из ссылки; не задано или не разбирается — null.',
        example: SHEET_ID,
        type: String,
        nullable: true,
    })
    spreadsheetId: string | null;

    @ApiProperty({
        description: 'Ссылка на файл по ID; нет ID — null.',
        example: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
        type: String,
        nullable: true,
    })
    spreadsheetUrl: string | null;

    @ApiProperty({
        description: 'Имя нашего листа в файле.',
        example: 'April: данные',
        type: String,
    })
    tabName: string;

    @ApiProperty({
        description:
            'Сегодняшние строки обновляются каждый час в рабочее время.',
        example: false,
        type: Boolean,
    })
    todayHourly: boolean;

    @ApiProperty({
        description:
            'Сколько прошлых дней ночью перезаписывается (вчера включительно).',
        example: 3,
        type: Number,
        minimum: 1,
        maximum: 31,
    })
    backfillDays: number;
}

export class KpiSheetWriteMarkDto implements KpiDaySheetWriteMark {
    @ApiProperty({
        description: 'Когда записали (ISO).',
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
            'ok — записан; error — запись не прошла; missing — не писался.',
        example: 'ok',
        type: String,
        enum: KPI_DAY_VIEW_STATUSES,
    })
    status: KpiDayViewStatus;

    @ApiProperty({
        description: 'Строк «менеджер» за день на листе.',
        example: 20,
        type: Number,
    })
    rowsCount: number;

    @ApiProperty({
        description: 'Когда записан (ISO); не писался — null.',
        example: '2026-12-20T22:30:12.000Z',
        type: String,
        nullable: true,
    })
    syncedAt: string | null;

    @ApiProperty({
        description: 'Почему не записан (по-русски); нет ошибки — null.',
        example: null,
        type: String,
        nullable: true,
    })
    error: string | null;

    @ApiProperty({
        description:
            'Итог записи: обновлено, дописано, мс, запросы; нет — null.',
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

export class KpiSheetLastErrorDto implements KpiSheetLastError {
    @ApiProperty({
        description: 'День, запись которого не прошла.',
        example: '2026-12-20',
        type: String,
    })
    day: string;

    @ApiProperty({
        description: 'Когда пробовали (ISO).',
        example: '2026-12-20T22:30:12.000Z',
        type: String,
        nullable: true,
    })
    at: string | null;

    @ApiProperty({
        description: 'Почему (по-русски).',
        example: 'Таблица не найдена: ссылка неверна или файл удалён.',
        type: String,
    })
    error: string;
}

export class KpiSheetPortalItemDto implements KpiSheetPortalItem {
    @ApiProperty({
        description: 'id портала в базе April.',
        example: 12,
        type: Number,
    })
    portalId: number;

    @ApiProperty({
        description: 'Домен портала.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Ночная запись включена.',
        example: true,
        type: Boolean,
    })
    enabled: boolean;

    @ApiProperty({
        description: 'ID таблицы; не задано — null.',
        example: SHEET_ID,
        type: String,
        nullable: true,
    })
    spreadsheetId: string | null;

    @ApiProperty({
        description: 'Ссылка на файл; нет ID — null.',
        example: `https://docs.google.com/spreadsheets/d/${SHEET_ID}/edit`,
        type: String,
        nullable: true,
    })
    spreadsheetUrl: string | null;

    @ApiProperty({
        description: 'Имя нашего листа.',
        example: 'April: данные',
        type: String,
    })
    tabName: string;

    @ApiProperty({
        description: 'Сегодняшние строки каждый час.',
        example: false,
        type: Boolean,
    })
    todayHourly: boolean;

    @ApiProperty({
        description: 'Последний записанный день; не писали — null.',
        example: '2026-12-20',
        type: String,
        nullable: true,
    })
    lastWrittenDay: string | null;

    @ApiProperty({
        description: 'Когда записан последний день (ISO); не писали — null.',
        example: '2026-12-20T22:30:12.000Z',
        type: String,
        nullable: true,
    })
    lastWrittenAt: string | null;

    @ApiProperty({
        description:
            'Последняя ошибка, если после неё не записан более поздний день; иначе null.',
        type: KpiSheetLastErrorDto,
        nullable: true,
    })
    lastError: KpiSheetLastErrorDto | null;
}

/** Ответ GET admin/kpi-sheet/list. */
export class KpiSheetPortalListResponseDto
    extends KpiSheetAccountDto
    implements KpiSheetPortalList
{
    @ApiProperty({
        description: 'Порталы, у которых запись включена или таблица указана.',
        type: [KpiSheetPortalItemDto],
    })
    portals: KpiSheetPortalItemDto[];
}
