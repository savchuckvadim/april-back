/**
 * Ответ GET admin/kpi-sheet/list. Классы повторяют доменные типы
 * (`implements`).
 */
import { ApiProperty } from '@nestjs/swagger';
import type {
    KpiSheetLastError,
    KpiSheetPortalItem,
    KpiSheetPortalList,
} from '../../types/kpi-sheet-admin.type';
import {
    KPI_SHEET_DTO_EXAMPLE,
    KpiSheetAccountDto,
} from './kpi-sheet-common.dto';

const SHEET_ID = KPI_SHEET_DTO_EXAMPLE.spreadsheetId;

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
            'Пометка к последнему записанному дню: записан в другой файл или лист, чем указан сейчас; нет — null.',
        example: null,
        type: String,
        nullable: true,
    })
    lastWrittenNote: string | null;

    @ApiProperty({
        description:
            'Сколько дней за последние 31 день (включая сегодня) с неустранённой ошибкой записи: последняя попытка записи дня не прошла. Удачная запись другого дня их не гасит; день уходит из счёта, только когда сам записан.',
        example: 1,
        type: Number,
    })
    errorDays: number;

    @ApiProperty({
        description:
            'Самая свежая из этих ошибок (по времени попытки): день, когда пробовали, текст; таких дней нет — null.',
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
