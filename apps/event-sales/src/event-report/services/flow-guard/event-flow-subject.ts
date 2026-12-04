import {
    EVENT_FLOW_SUBJECT_KIND,
    EventFlowSubject,
} from '@lib/event-report-flow';
import { EventSalesFlowDto } from '../../dto/event-sale-flow/event-sales-flow.dto';
import { EnumWorkStatusCode } from '../../types/report-types';
import {
    reportClosesTask,
    reportTaskFlagsOf,
} from '../task/report-closes-task';

/**
 * Предмет отчёта — то, по чему второй такой же отчёт подряд был бы дублем.
 *
 * Случай garant 06.10.2026: отчёт шёл долго, руководитель вернулся к списку,
 * где дело ещё висело открытым, и отправил его второй раз — у сделки две
 * пары записей KPI, два комментария и две строки истории. Повтор с тем же
 * номером операции бэк и раньше не выполнял, но второй отчёт — это новая
 * операция.
 *
 *  - `task` — отчёт закрывает дело: второй отчёт, закрывающий то же дело, —
 *    дубль всегда;
 *  - `outcome` — итог без дела (кнопки «Продажа» / «Отказ»): дубль — тот же
 *    итог по той же сделке (компании, лиду). Другой итог дублем не считается:
 *    исправить ошибочный отказ продажей можно сразу.
 *
 * Перенос, новое событие, недозвон и нерезультативный звонок без финала
 * предмета не имеют: таких отчётов по одному делу бывает несколько подряд.
 * Сам замок и текст отказа — в @lib/event-report-flow (их берёт и админка).
 */
const positiveId = (raw: unknown): number | null => {
    const id = Number(raw);
    return Number.isInteger(id) && id > 0 ? id : null;
};

/**
 * Чья работа. Сделка точнее компании: руководитель закрывает сделки одной
 * компании одну за другой, и итог по второй сделке дублем не является.
 */
const ownerOf = (dto: EventSalesFlowDto): string | null => {
    const dealId = positiveId(dto.context?.dealId);
    if (dealId) return `deal:${dealId}`;
    const companyId = positiveId(dto.context?.companyId);
    if (companyId) return `company:${companyId}`;
    const leadId = positiveId(dto.context?.leadId);
    if (leadId) return `lead:${leadId}`;
    return null;
};

/** Итог словами — для текста отказа второму отчёту. */
const OUTCOME_NAME: Partial<Record<EnumWorkStatusCode, string>> = {
    [EnumWorkStatusCode.fail]: 'Отказ',
    [EnumWorkStatusCode.success]: 'Продажа',
};

export const eventFlowSubjectOf = (
    dto: EventSalesFlowDto,
): EventFlowSubject | null => {
    const flags = reportTaskFlagsOf(dto);
    const taskId = positiveId(dto.currentTask?.id);
    if (taskId) {
        return reportClosesTask(flags)
            ? { kind: EVENT_FLOW_SUBJECT_KIND.task, key: `task:${taskId}` }
            : null;
    }

    const workStatus = dto.report?.workStatus?.current?.code;
    if (!workStatus || !flags.isFinal) return null;
    const owner = ownerOf(dto);
    if (!owner) return null;
    const outcomeName = OUTCOME_NAME[workStatus];
    return {
        kind: EVENT_FLOW_SUBJECT_KIND.outcome,
        key: `outcome:${owner}:${workStatus}`,
        ...(outcomeName ? { outcomeName } : {}),
    };
};
