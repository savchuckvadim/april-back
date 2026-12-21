import { ApiProperty } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsArray, IsString, ValidateNested, IsNumber } from 'class-validator';
// Общие обёртки над внешними интерфейсами вынесены в @lib/shared
// (используются также приложением kpi-report-service).
import { BitrixUser, FieldItem } from '@lib/shared';

export { BitrixUser, FieldItem };

// export enum EDownloadType {
//     EXCEL = 'excel',
//     PDF = 'pdf',
// }

export class DateRangeDto {
    @ApiProperty({ description: 'From date' })
    @IsString()
    from: string;

    @ApiProperty({ description: 'To date' })
    @IsString()
    to: string;
}
export class ReportData {
    @ApiProperty({ description: 'User ID' })
    @IsNumber()
    id: number;

    @ApiProperty({ description: 'User data' })
    @ValidateNested()
    @Type(() => BitrixUser)
    user: BitrixUser;

    @ApiProperty({ description: 'User name' })
    @IsString()
    userName?: string;

    @ApiProperty({ description: 'KPI data' })
    @IsArray()
    @ValidateNested({ each: true })
    @Type(() => KPI)
    kpi: KPI[];
}

// export class KpiReportDto {
//     // @IsEnum(EDownloadType)
//     // type: EDownloadType;

//     @IsArray()
//     @ValidateNested({ each: true })
//     @Type(() => ReportData)
//     report: ReportData[];

//     @Type(() => DateRangeDto)
//     @ValidateNested()
//     date: DateRangeDto;
// }

export class KPIAction {
    @IsNumber()
    id: number;

    @IsString()
    name: string;
}

// export class KPIListItem {
//     @IsNumber()
//     id: number;

//     @IsString()
//     crm: string;

//     @IsString()
//     name: string;

//     @IsString()
//     date: string;

//     @IsString()
//     file: string;

//     @IsString()
//     link: string;

//     @ValidateNested()
//     @Type(() => KPIAction)
//     action: KPIAction;
// }

export class Filter {
    @IsNumber()
    order: number;

    @ValidateNested()
    @Type(() => FieldItem)
    actionItem: FieldItem;

    @ValidateNested()
    @Type(() => FieldItem)
    actionTypeItem: FieldItem;

    @IsString()
    innerCode: FilterInnerCode;

    @IsString()
    name?: string;

    @IsString()
    code: FilterCode;
}

/** Коды базовых колонок отчёта (без подколонок). */
export type BaseFilterInnerCode =
    | 'result_communication_done'
    | 'result_communication_plan'
    // «К исполнению»: запланировано на период по дате следующей коммуникации
    // (включается настройкой портала report_view_due_enabled).
    | 'result_communication_due'
    | 'call_due'
    | 'site_due'
    | 'presentation_due'
    | 'call_plan'
    | 'call_expired'
    | 'call_done'
    | 'call_pound'
    | 'call_act_noresult_fail'
    // Звонок по решению отдельно — «в т. ч.» к «Звонку» (настройка портала
    // report_view_decision_calls): сам он остаётся и в call_plan/call_done.
    | 'call_in_progress_plan'
    | 'call_in_progress_done'
    // Заявка с сайта — свои колонки («План Заявка» / «Заявка»), входят в
    // сводные «План» и «Результативные» вместе со звонком и презентацией.
    | 'site_plan'
    | 'site_done'
    | 'presentation_plan'
    | 'presentation_expired'
    | 'presentation_done'
    | 'presentation_pound'
    | 'presentation_act_noresult_fail'
    | 'presentation_uniq_plan'
    | 'presentation_uniq_expired'
    | 'presentation_uniq_done'
    | 'presentation_uniq_pound'
    | 'presentation_uniq_act_noresult_fail'
    | 'presentation_contact_uniq_plan'
    | 'presentation_contact_uniq_done'
    | 'ev_offer_act_send'
    | 'ev_offer_pres_act_send'
    | 'ev_invoice_act_send'
    | 'ev_invoice_pres_act_send'
    | 'ev_contract_act_send'
    // Поставка: запись документного потока после конструктора (действие done).
    | 'ev_supply_done'
    | 'ev_success_done'
    | 'ev_fail_done'
    // Записи с автоматическими признаками (17.12.2026): «Взято в работу»
    // (report_view_taken_to_work, с разрезом `__ct__state`/`__ct__commerc`)
    // и «На решение» (report_view_sent_to_decision).
    | 'taken_to_work'
    | 'sent_to_decision'
    // Просрочено по задачам группы обзвона (report_view_tasks_overdue).
    | 'tasks_overdue';

/**
 * Подколонка показателя: признак события (`<база>__tag__<признак>`) и
 * разрез по типу клиента (`<база>__ct__<корзина>`, в т. ч. у подколонки
 * признака). Состав — по настройкам портала report_view_tag_columns и
 * report_view_client_type_split.
 */
export type ReportBreakdownInnerCode =
    | `${BaseFilterInnerCode}__tag__${string}`
    | `${BaseFilterInnerCode}__ct__${string}`;

/** Код колонки отчёта: базовая колонка либо её подколонка. */
export type FilterInnerCode = BaseFilterInnerCode | ReportBreakdownInnerCode;

export type FilterCode =
    | 'xo_plan' //тип события презентация, звонок
    | 'xo_expired' // событие запланирован, совершен
    | 'xo_done' // дата события
    | 'xo_pound'
    | 'xo_act_noresult_fail'
    // Заявка с сайта / входящий звонок: свои коды события (типы xoRequest и
    // xoLead в event-sales), но в сводке считаются «Звонком».
    | 'site_plan'
    | 'site_expired'
    | 'site_done'
    | 'site_pound'
    | 'site_act_noresult_fail'
    | 'come_call_plan'
    | 'come_call_expired'
    | 'come_call_done'
    | 'come_call_pound'
    | 'come_call_act_noresult_fail'
    | 'call_plan'
    | 'call_expired'
    | 'call_done'
    | 'call_pound'
    | 'call_act_noresult_fail'
    | 'call_in_progress_plan'
    | 'call_in_progress_expired'
    | 'call_in_progress_done'
    | 'call_in_progress_pound'
    | 'call_in_progress_act_noresult_fail'
    | 'call_in_money_plan'
    | 'call_in_money_expired'
    | 'call_in_money_done'
    | 'call_in_money_pound'
    | 'call_in_money_act_noresult_fail'
    | 'presentation_plan'
    | 'presentation_expired'
    | 'presentation_done'
    | 'presentation_pound'
    | 'presentation_act_noresult_fail'
    | 'presentation_uniq_plan'
    | 'presentation_uniq_expired'
    | 'presentation_uniq_done'
    | 'presentation_uniq_pound'
    | 'presentation_uniq_act_noresult_fail'
    | 'ev_offer_act_send'
    | 'ev_offer_pres_act_send'
    | 'ev_invoice_act_send'
    | 'ev_invoice_pres_act_send'
    | 'ev_contract_act_send'
    | 'ev_supply_done'
    | 'ev_success_done'
    | 'ev_fail_done';

export class KPI {
    @IsString()
    id: string;

    @ValidateNested()
    @Type(() => Filter)
    action: Filter;

    @IsNumber()
    count: number;

    // @IsArray()
    // @ValidateNested({ each: true })
    // @Type(() => KPIListItem)
    // list?: Array<KPIListItem>;
}
