import { ApiProperty } from '@nestjs/swagger';
import { Equals, IsBoolean, IsIn } from 'class-validator';
import {
    KPI_RESEND_MODES,
    KPI_RESEND_ROW_ACTIONS,
    KPI_RESEND_STATUSES,
    type KpiResendMode,
    type KpiResendNearbyRow,
    type KpiResendResult,
    type KpiResendRow,
    type KpiResendRowAction,
    type KpiResendState,
    type KpiResendStatus,
} from '@lib/event-report-flow';
import { EventReportJournalRefDto } from './event-report-journal-query.dto';

/** Запись строк KPI — только с явным подтверждением. */
export class KpiResendWriteDto extends EventReportJournalRefDto {
    @ApiProperty({
        description:
            'Подтверждение записи после предпросмотра. Без true строки не пишутся.',
        example: true,
        type: Boolean,
    })
    @IsBoolean()
    @Equals(true, {
        message:
            'Запись строк KPI нужно подтвердить: передайте confirm = true после предпросмотра.',
    })
    confirm: boolean;
}

/** Опрос состояния «Дослать KPI». */
export class KpiResendQueryDto extends EventReportJournalRefDto {
    @ApiProperty({
        description: 'Шаг: preview — предпросмотр, write — запись.',
        enum: KPI_RESEND_MODES,
        example: 'preview',
    })
    @IsIn(KPI_RESEND_MODES as unknown as string[])
    mode: KpiResendMode;
}

/** Строка, которую собрал отчёт. */
export class KpiResendRowDto implements KpiResendRow {
    @ApiProperty({
        description: 'Список: kpi — «ОП KPI», history — «ОП История».',
        example: 'kpi',
        type: String,
    })
    list: string;

    @ApiProperty({
        description: 'Сценарий строки отчёта (report, plan, final…).',
        example: 'report',
        type: String,
        nullable: true,
    })
    scenario: string | null;

    @ApiProperty({
        description: 'Название строки.',
        example: 'Холодный звонок',
        type: String,
    })
    name: string;

    @ApiProperty({
        description: 'Дата события строки, как она уйдёт в список.',
        example: '04.12.2026 11:09:45',
        type: String,
        nullable: true,
    })
    eventDate: string | null;

    @ApiProperty({
        description: 'Код элемента — по нему второе нажатие строку не задвоит.',
        example: 'kpi_187019_0f2b7d0e_report',
        type: String,
    })
    code: string;

    @ApiProperty({
        description:
            'add — запишется; exists — строка с этим кодом уже есть; written — записана; rejected — Битрикс отклонил.',
        enum: KPI_RESEND_ROW_ACTIONS,
        example: 'add',
    })
    action: KpiResendRowAction;

    @ApiProperty({
        description: 'Id строки в списке: существующей или записанной.',
        example: 235171,
        type: Number,
        nullable: true,
    })
    elementId: number | null;

    @ApiProperty({
        description: 'Почему Битрикс отклонил строку; null — не отклонял.',
        example: null,
        type: String,
        nullable: true,
    })
    error: string | null;
}

/** Строка списка рядом по времени — возможно, её записал сам отчёт. */
export class KpiResendNearbyRowDto implements KpiResendNearbyRow {
    @ApiProperty({
        description: 'Список: kpi или history.',
        example: 'history',
        type: String,
    })
    list: string;

    @ApiProperty({
        description: 'Id строки в списке.',
        example: 235175,
        type: Number,
    })
    elementId: number;

    @ApiProperty({
        description: 'Название строки.',
        example: 'Холодный звонок',
        type: String,
    })
    name: string;

    @ApiProperty({
        description: 'Дата события строки.',
        example: '04.12.2026 11:09:45',
        type: String,
        nullable: true,
    })
    eventDate: string | null;

    @ApiProperty({
        description: 'Код элемента; у строк отчёта — случайный суффикс.',
        example: 'history_187019_mipq3k_8f2a1b3c',
        type: String,
        nullable: true,
    })
    code: string | null;
}

/** Итог предпросмотра или записи. */
export class KpiResendResultDto implements KpiResendResult {
    @ApiProperty({
        description: 'Шаг.',
        enum: KPI_RESEND_MODES,
        example: 'preview',
    })
    mode: KpiResendMode;

    @ApiProperty({
        description:
            'Момент события отчёта, ISO: от него даты строк и поиск соседей.',
        example: '2026-12-04T08:09:45.000Z',
        type: String,
    })
    eventAt: string;

    @ApiProperty({
        description:
            'Привязка, по которой искали строки рядом; null — нет клиента.',
        example: 'CO_187019',
        type: String,
        nullable: true,
    })
    link: string | null;

    @ApiProperty({ description: 'Строки отчёта.', type: [KpiResendRowDto] })
    rows: KpiResendRowDto[];

    @ApiProperty({
        description:
            'Предпросмотр — сколько будет записано; запись — сколько записано.',
        example: 4,
        type: Number,
    })
    toWrite: number;

    @ApiProperty({
        description: 'Сколько строк с этими кодами уже есть (не пишутся).',
        example: 0,
        type: Number,
    })
    existing: number;

    @ApiProperty({
        description:
            'Строки списков по той же привязке ±10 минут от события (только предпросмотр).',
        type: [KpiResendNearbyRowDto],
    })
    nearby: KpiResendNearbyRowDto[];

    @ApiProperty({
        description: 'Предупреждения словами.',
        example: [],
        type: [String],
    })
    warnings: string[];
}

/** Состояние «Дослать KPI» — ответ на запуск и на опрос. */
export class KpiResendStateDto implements KpiResendState {
    @ApiProperty({
        description: 'Домен портала.',
        example: 'garantservisvoronezh.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Номер операции отчёта.',
        example: '0f2b7d0e-2a1e-4a63-9a0a-9f1f2a3b4c5d',
        type: String,
    })
    operationId: string;

    @ApiProperty({
        description: 'Шаг.',
        enum: KPI_RESEND_MODES,
        example: 'preview',
    })
    mode: KpiResendMode;

    @ApiProperty({
        description:
            'Состояние: в очереди, идёт, готово, не выполнено (причина в error).',
        enum: KPI_RESEND_STATUSES,
        example: 'done',
    })
    status: KpiResendStatus;

    @ApiProperty({
        description: 'Кто запустил (логин админки).',
        example: 'vadim',
        type: String,
        nullable: true,
    })
    requestedBy: string | null;

    @ApiProperty({
        description: 'Момент последнего изменения, ISO.',
        example: '2026-12-04T09:05:00.000Z',
        type: String,
    })
    updatedAt: string;

    @ApiProperty({
        description: 'Причина отказа словами; null — ошибки нет.',
        example: null,
        type: String,
        nullable: true,
    })
    error: string | null;

    @ApiProperty({
        description: 'Техническая причина отказа — для разбора.',
        example: null,
        type: String,
        nullable: true,
    })
    errorDetail: string | null;

    @ApiProperty({
        description: 'Итог; null — ещё не готово или отказ.',
        type: KpiResendResultDto,
        nullable: true,
    })
    result: KpiResendResultDto | null;
}
