import { Injectable } from '@nestjs/common';
import { IFieldItem } from '@lib/portal-lib/portal/interfaces/portal.interface';
import {
    EnumSalesKpiEventAction,
    EnumSalesKpiEventType,
} from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list.enum';
import { Filter, FilterCode, FilterInnerCode } from '../../shared/dto/kpi.dto';

/**
 * Типы события, которые в отчёте ОП считаются «Звонком» (одна строка
 * `call_plan`/`call_done`).
 *
 * `come_call` («Входящий звонок») добавлен вместе с типами `xoRequest`/
 * `xoLead` в event-sales: пишется своим кодом события, но в сводке остаётся
 * в той же строке, что и холодный звонок. `site` («Заявка с сайта») с
 * 09.12.2026 в группу не входит — у заявки свои колонки `site_plan`/
 * `site_done` (решение владельца), иначе её записи в батч звонка не
 * попадали и из отчёта исчезали.
 *
 * Единственный источник группы: отсюда же AI-аналитика берёт коды, слитые
 * в `call_done` (`CALL_DONE_MERGED_EVENT_TYPE_CODES`), а «К исполнению» —
 * типы колонки звонка.
 */
export const CALL_EVENT_TYPE_CODES = [
    EnumSalesKpiEventType.xo,
    EnumSalesKpiEventType.come_call,
    EnumSalesKpiEventType.call,
    EnumSalesKpiEventType.call_in_progress,
    EnumSalesKpiEventType.call_in_money,
] as const;

/** Код типа события (item'а портала) входит в группу «Звонок». */
export const isCallEventType = (code: string): boolean =>
    (CALL_EVENT_TYPE_CODES as readonly string[]).includes(code);

/** Типы презентаций — у каждого своя пара колонок (`<тип>_plan`/`<тип>_done`). */
const PRESENTATION_EVENT_TYPE_CODES: readonly string[] = [
    EnumSalesKpiEventType.presentation,
    EnumSalesKpiEventType.presentation_uniq,
    EnumSalesKpiEventType.presentation_contact_uniq,
];

/**
 * Только `done`: исходы (продажа и отказ «в плане» не бывают) и поставка —
 * её пишет документный поток после конструктора действием «состоялось»
 * (колонка «Поставка» рядом с документами, без настройки портала).
 */
const DONE_ONLY_EVENT_TYPE_CODES: readonly string[] = [
    EnumSalesKpiEventType.ev_supply,
    EnumSalesKpiEventType.ev_success,
    EnumSalesKpiEventType.ev_fail,
];

/**
 * Звонок по решению отдельными колонками «в т. ч.» (настройка портала
 * report_view_decision_calls): тот же тип остаётся и в группе «Звонок» —
 * сводные цифры не меняются (решение владельца 09.12.2026).
 */
export const DECISION_CALL_INNER_CODES = [
    'call_in_progress_plan',
    'call_in_progress_done',
] as const satisfies readonly FilterInnerCode[];

/** innerCode — отдельная колонка звонка по решению. */
export const isDecisionCallInnerCode = (innerCode: string): boolean =>
    (DECISION_CALL_INNER_CODES as readonly string[]).includes(innerCode);

/** Названия отдельных колонок звонка по решению (как у «Звонка»: «План …»). */
const DECISION_CALL_COLUMN_NAME = 'Звонок по решению';

/** Документы: действие «отправлено» (`act_send`). */
const DOCUMENT_EVENT_TYPE_CODES: readonly string[] = [
    EnumSalesKpiEventType.ev_offer,
    EnumSalesKpiEventType.ev_offer_pres,
    EnumSalesKpiEventType.ev_invoice,
    EnumSalesKpiEventType.ev_invoice_pres,
    EnumSalesKpiEventType.ev_contract,
];

/** Названия колонок документов, отличные от названия типа на портале. */
const DOCUMENT_COLUMN_NAMES: Readonly<Record<string, string>> = {
    [EnumSalesKpiEventType.ev_offer]: 'КП',
    [EnumSalesKpiEventType.ev_offer_pres]: 'КП после презентации',
};

/** Порядок колонок отчёта по innerCode; неизвестный — 0 (в начало). */
const ACTION_ORDER: Readonly<Partial<Record<FilterInnerCode, number>>> = {
    call_plan: 1,
    call_done: 2,
    call_in_progress_plan: 3,
    call_in_progress_done: 4,
    site_plan: 5,
    site_done: 6,
    presentation_plan: 7,
    presentation_done: 8,
    presentation_uniq_plan: 9,
    presentation_uniq_done: 10,
    presentation_contact_uniq_plan: 11,
    presentation_contact_uniq_done: 12,
    ev_offer_act_send: 13,
    ev_offer_pres_act_send: 14,
    ev_invoice_act_send: 15,
    ev_invoice_pres_act_send: 16,
    ev_contract_act_send: 17,
    ev_supply_done: 18,
    ev_success_done: 19,
    ev_fail_done: 20,
};

@Injectable()
export class ActionService {
    getActionWithTypeData(actionType: IFieldItem, action: IFieldItem): Filter {
        const result: Partial<Filter> = {};

        // Коды item'ов портала — значения реестра списка KPI (pbx-typing):
        // сравниваем как enum, а не как произвольные строки.
        const atCode = actionType.code as EnumSalesKpiEventType;
        const acCode = action.code as EnumSalesKpiEventAction;

        switch (acCode) {
            case EnumSalesKpiEventAction.plan:
            case EnumSalesKpiEventAction.done: {
                const { actionName } = this.getFeminineActionForm(acCode);
                if (isCallEventType(atCode)) {
                    result.innerCode = `call_${acCode}` as FilterInnerCode;
                    result.name = `Звонок`;
                } else if (atCode === EnumSalesKpiEventType.site) {
                    result.innerCode = `site_${acCode}` as FilterInnerCode;
                    result.name = 'Заявка';
                } else if (PRESENTATION_EVENT_TYPE_CODES.includes(atCode)) {
                    result.innerCode = `${atCode}_${acCode}` as FilterInnerCode;
                    const { actionTypeName } =
                        this.getFeminineActionTypeForm(atCode);
                    result.name = ` ${actionTypeName}`;
                } else if (
                    DONE_ONLY_EVENT_TYPE_CODES.includes(atCode) &&
                    acCode !== EnumSalesKpiEventAction.plan
                ) {
                    result.innerCode = `${atCode}_${acCode}` as FilterInnerCode;
                    result.name = actionType.name;
                } else {
                    break;
                }
                if (actionName) {
                    result.name = `${actionName} ${result.name}`;
                }
                result.code = `${atCode}_${acCode}` as FilterCode;
                result.actionItem = action;
                result.actionTypeItem = actionType;
                break;
            }

            case EnumSalesKpiEventAction.act_send: {
                if (DOCUMENT_EVENT_TYPE_CODES.includes(atCode)) {
                    result.code = `${atCode}_${acCode}` as FilterCode;
                    result.innerCode = `${atCode}_${acCode}` as FilterInnerCode;
                    result.name =
                        DOCUMENT_COLUMN_NAMES[atCode] ?? actionType.name;
                    result.actionItem = action;
                    result.actionTypeItem = actionType;
                }

                break;
            }

            default:
                break;
        }
        result.order = this.getActionOrder(result.innerCode);
        return result as Filter;
    }

    /**
     * Отдельная колонка звонка по решению («План Звонок по решению» /
     * «Звонок по решению») для сочетания «тип × действие»; не звонок по
     * решению или не план/состоялся — null. Основное действие этого типа
     * (`getActionWithTypeData`) остаётся в группе «Звонок».
     */
    getDecisionCallAction(
        actionType: IFieldItem,
        action: IFieldItem,
    ): Filter | null {
        const atCode = actionType.code as EnumSalesKpiEventType;
        const acCode = action.code as EnumSalesKpiEventAction;
        if (
            atCode !== EnumSalesKpiEventType.call_in_progress ||
            (acCode !== EnumSalesKpiEventAction.plan &&
                acCode !== EnumSalesKpiEventAction.done)
        ) {
            return null;
        }
        const innerCode: FilterInnerCode = `call_in_progress_${acCode}`;
        const { actionName } = this.getFeminineActionForm(acCode);
        return {
            innerCode,
            code: innerCode,
            name: actionName
                ? `${actionName} ${DECISION_CALL_COLUMN_NAME}`
                : DECISION_CALL_COLUMN_NAME,
            actionItem: action,
            actionTypeItem: actionType,
            order: this.getActionOrder(innerCode),
        };
    }

    /** Женская форма действия: «План» перед названием типа. */
    private getFeminineActionForm(actionCode: EnumSalesKpiEventAction): {
        actionName: string;
    } {
        return {
            actionName:
                actionCode === EnumSalesKpiEventAction.plan ? 'План' : '',
        };
    }

    private getFeminineActionTypeForm(actionTypeCode: EnumSalesKpiEventType): {
        actionTypeName: string;
    } {
        let actionTypeName = '';

        if (actionTypeCode === EnumSalesKpiEventType.presentation) {
            actionTypeName = 'Презентация';
        } else if (actionTypeCode === EnumSalesKpiEventType.presentation_uniq) {
            actionTypeName = 'През. уникальная';
        } else if (
            actionTypeCode === EnumSalesKpiEventType.presentation_contact_uniq
        ) {
            actionTypeName = 'През. по контакту';
        }

        return { actionTypeName };
    }

    private getActionOrder(actionCode: FilterInnerCode | undefined): number {
        return actionCode === undefined ? 0 : (ACTION_ORDER[actionCode] ?? 0);
    }
}
