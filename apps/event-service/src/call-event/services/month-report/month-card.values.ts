import { IBXDeal } from '@/modules/bitrix';
import { PbxServiceMonthFieldCode as Field } from '@lib/portal-lib/pbx';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { PBX_SALES_KONSTRUCTOR_FIELD_CODES } from '@lib/portal-lib/pbx-domain/field/type/sales/konstructor/pbx-sales-konstructor-field.type';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { isoToCrmDateTime } from '../../../ork-history';
import { HistoryTotals } from '../../lib/history-totals';
import { deadlineText, OpenTask } from '../../lib/open-tasks.util';
import { ServiceCompanyFieldCode } from '../../types/service-company-field.enum';
import { MonthCardValues } from './month-report.type';

/** Так в названии задачи узнают обучение, в том числе первичное. */
const EDU_TASK = 'обучение';

/** Даты сделки → поля карточки месяца. */
const DEAL_DATES: ReadonlyArray<readonly [string, Field]> = [
    [PBX_SALES_EVENT_FIELD_CODES.call_last_date, Field.date_last_call],
    [ServiceCompanyFieldCode.ork_last_edu_date, Field.date_last_edu],
    [PBX_SALES_KONSTRUCTOR_FIELD_CODES.supply_date, Field.supply_date],
    [PBX_SALES_KONSTRUCTOR_FIELD_CODES.contract_start, Field.contract_start],
    [PBX_SALES_KONSTRUCTOR_FIELD_CODES.contract_end, Field.contract_end],
];

/** Счётчики и даты из «ОРК История». Пустая дата не затирает прежнюю. */
export const historyValues = (totals: HistoryTotals): MonthCardValues => ({
    [Field.count_communication_fact]: totals.done,
    [Field.count_communication_incoming]: totals.incoming,
    [Field.count_communication_outgoing]: totals.outgoing,
    [Field.count_call]: totals.calls,
    [Field.count_face]: totals.faces,
    [Field.count_presentation]: totals.presentations,
    [Field.count_edu]: totals.edus,
    [Field.count_first_edu]: totals.firstEdus,
    [Field.count_signal]: totals.signals,
    [Field.count_success_signal]: totals.doneSignals,
    [Field.responsible_presentation]: totals.presentationBy,
    [Field.responsible_edu]: totals.eduBy,
    [Field.responsible_first_edu]: totals.firstEduBy,
    ...(totals.lastCallDate && {
        [Field.date_last_call]: totals.lastCallDate,
    }),
    ...(totals.lastEduDate && { [Field.date_last_edu]: totals.lastEduDate }),
});

/** Следующий звонок и обучение — из открытых задач; задач нет — пусто. */
export const nextDatesValues = (
    tasks: readonly OpenTask[],
): MonthCardValues => ({
    [Field.date_next_call]: deadlineText(tasks[0]),
    [Field.date_next_edu]: deadlineText(
        tasks.find(({ title }) => title.toLowerCase().includes(EDU_TASK)),
    ),
});

/** Договор, поставка, конкурент и комплект из сервисной сделки. */
export const dealValues = (
    portal: PortalModel,
    deal: IBXDeal | null,
    productNames: string[],
): MonthCardValues => {
    if (!deal) return {};
    const read = (code: string): string => {
        const field = portal.getDealFieldByCode(code);
        const name = field
            ? portal.getFieldBitrixId(field)
            : `UF_CRM_${code.toUpperCase()}`;
        const value: unknown = (deal as unknown as Record<string, unknown>)[
            name
        ];
        return typeof value === 'string' || typeof value === 'number'
            ? String(value)
            : '';
    };
    const values: MonthCardValues = {
        [Field.complect_name]: productNames,
    };
    for (const [code, target] of DEAL_DATES) {
        const date = read(code);
        if (date) values[target] = isoToCrmDateTime(date).slice(0, 16) || date;
    }
    const concurent = read(PBX_SALES_EVENT_FIELD_CODES.op_concurents);
    if (concurent) {
        values[Field.concurent] =
            portal.getDealFieldItemByBitrixID(Number(concurent))?.name ?? '';
    }
    return values;
};
