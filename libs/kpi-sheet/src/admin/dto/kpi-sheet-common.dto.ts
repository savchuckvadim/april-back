/**
 * Общие части ответов admin/kpi-sheet/*: ключ и маршрут, разобранные
 * настройки портала. Классы повторяют доменные типы (`implements`).
 */
import { ApiProperty } from '@nestjs/swagger';
import type {
    KpiSheetAccountView,
    KpiSheetSettingsView,
} from '../../types/kpi-sheet-admin.type';

export const KPI_SHEET_DTO_EXAMPLE = {
    email: 'april-bitrix@april-kpi-report.iam.gserviceaccount.com',
    spreadsheetId: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
} as const;
const EMAIL = KPI_SHEET_DTO_EXAMPLE.email;
const SHEET_ID = KPI_SHEET_DTO_EXAMPLE.spreadsheetId;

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
