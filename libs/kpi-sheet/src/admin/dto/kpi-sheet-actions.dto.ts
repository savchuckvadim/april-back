/**
 * Ответы POST admin/kpi-sheet/check и write. Классы повторяют доменные
 * типы (`implements`).
 */
import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_SHEET_ERROR_CODES,
    type KpiSheetErrorCode,
} from '../../constants/kpi-sheet-messages.const';
import {
    KPI_SHEET_WRITE_STATUSES,
    type KpiSheetCheckResult,
    type KpiSheetWriteResult,
    type KpiSheetWriteStatus,
} from '../../types/kpi-sheet-admin.type';

/** Ответ POST admin/kpi-sheet/check. */
export class KpiSheetCheckResponseDto implements KpiSheetCheckResult {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description:
            'Файл открыт, наш лист есть или создан, пробная запись прошла.',
        example: true,
        type: Boolean,
    })
    ok: boolean;

    @ApiProperty({
        description:
            'Код причины отказа (для подсветки в админке); всё хорошо — null. ' +
            'Текст для человека — в message.',
        example: null,
        type: String,
        enum: KPI_SHEET_ERROR_CODES,
        nullable: true,
    })
    errorCode: KpiSheetErrorCode | null;

    @ApiProperty({
        description: 'Итог словами: что получилось или что сделать.',
        example: 'Доступ есть: наш лист на месте, пробная запись прошла.',
        type: String,
    })
    message: string;

    @ApiProperty({
        description: 'ID таблицы из настроек; не задан — null.',
        example: '1AbCdEfGhIjKlMnOpQrStUvWxYz0123456789',
        type: String,
        nullable: true,
    })
    spreadsheetId: string | null;

    @ApiProperty({
        description: 'Название файла; файл не открылся — null.',
        example: 'KPI отдела продаж 2026',
        type: String,
        nullable: true,
    })
    fileTitle: string | null;

    @ApiProperty({
        description: 'Имя нашего листа.',
        example: 'April: данные',
        type: String,
    })
    tabName: string;

    @ApiProperty({
        description: 'Наш лист уже был до проверки.',
        example: true,
        type: Boolean,
    })
    tabExisted: boolean;

    @ApiProperty({
        description: 'Наш лист создан проверкой (с шапкой).',
        example: false,
        type: Boolean,
    })
    tabCreated: boolean;

    @ApiProperty({
        description:
            'Лист с нашим названием и нашей раскладкой был без метки портала — ' +
            'принят как наш, метка поставлена.',
        example: false,
        type: Boolean,
    })
    tabAdopted: boolean;

    @ApiProperty({
        description:
            'Пробная запись в служебную ячейку прошла — права «Редактор», а ' +
            'не «Читатель».',
        example: true,
        type: Boolean,
    })
    probeWritten: boolean;

    @ApiProperty({
        description: 'Адрес служебной учётной записи; ключа нет — null.',
        example: 'april-bitrix@april-kpi-report.iam.gserviceaccount.com',
        type: String,
        nullable: true,
    })
    serviceAccountEmail: string | null;

    @ApiProperty({
        description: 'Запросы шли через исходящий прокси.',
        example: false,
        type: Boolean,
    })
    viaProxy: boolean;

    @ApiProperty({
        description: 'Сколько заняла проверка, мс.',
        example: 1850,
        type: Number,
    })
    ms: number;

    @ApiProperty({
        description: 'Запросов к Google.',
        example: 3,
        type: Number,
    })
    requests: number;

    @ApiProperty({
        description:
            'Предупреждения по настройкам портала (выключено, нет хранилища, нет планов).',
        example: [
            'Планы по дням выключены — колонок планов на листе не будет.',
        ],
        type: [String],
    })
    notes: string[];
}

/** Ответ POST admin/kpi-sheet/write. */
export class KpiSheetWriteResponseDto implements KpiSheetWriteResult {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'alfacentr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description:
            'queued — джоба записи поставлена; already-running — у портала уже ' +
            'идёт или ждёт запись; not-configured — таблица не задана.',
        example: 'queued',
        type: String,
        enum: KPI_SHEET_WRITE_STATUSES,
    })
    status: KpiSheetWriteStatus;

    @ApiProperty({
        description:
            'Первый день записи; не задан — окно ночной записи (null).',
        example: '2026-12-18',
        type: String,
        nullable: true,
    })
    from: string | null;

    @ApiProperty({
        description: 'Последний день записи; не задан — null.',
        example: '2026-12-20',
        type: String,
        nullable: true,
    })
    to: string | null;

    @ApiProperty({
        description:
            'jobId в очереди kpi-google-sheet: kpi-google-sheet:manual:{домен}:{с}:{по}:{метка}; не ставили — null.',
        example:
            'kpi-google-sheet:manual:alfacentr.bitrix24.ru:2026-12-18:2026-12-20:1766300000000',
        type: String,
        nullable: true,
    })
    jobId: string | null;

    @ApiProperty({
        description: 'Пояснение для человека.',
        example: 'Запись дней 2026-12-18 — 2026-12-20 поставлена в очередь.',
        type: String,
    })
    message: string;

    @ApiProperty({
        description: 'Предупреждения по настройкам портала.',
        example: [],
        type: [String],
    })
    notes: string[];
}
