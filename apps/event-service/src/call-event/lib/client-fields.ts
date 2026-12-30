import { IBXCompany } from '@/modules/bitrix';
import { toMultiFieldEntryLines } from '@lib/bitrix/consts/batch.consts';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { BatchFieldValue } from '../../shared/batch/batch-fields';
import { CallingEventType } from '../types/calling-event.enum';
import { ServiceCompanyFieldCode as Field } from '../types/service-company-field.enum';
import { CallEventContext } from './call-event.context';
import { deadlineText, OpenTask } from './open-tasks.util';
import { isSameMonth, toShortDateTime } from './service-dates.util';

/** Поля компании по кодам. Те же поля с теми же именами есть у сделки. */
export type ClientFields = Partial<Record<Field, BatchFieldValue>>;

const HISTORY_LIMIT = 8;

/** Тема, по которой у компании свой счёт: презентации и обучения. */
interface ClientTopic {
    /** Код результата в отчёте менеджера. */
    result: CallingEventType.presentation | CallingEventType.edu;
    /** Типы плана, которые считаются следующим событием темы. */
    plans: readonly string[];
    /** Начало названия задачи; дальше в нём — предмет встречи. */
    taskPrefix: string;
    count: Field;
    last: { name: Field; date: Field };
    next: { name: Field; date: Field };
}

const TOPICS: readonly ClientTopic[] = [
    {
        result: CallingEventType.presentation,
        plans: [CallingEventType.presentation],
        taskPrefix: 'Презентация:',
        count: Field.ork_pres_count,
        last: {
            name: Field.ork_last_pres_name,
            date: Field.ork_last_pres_date,
        },
        next: {
            name: Field.ork_next_pres_name,
            date: Field.ork_next_pres_date,
        },
    },
    {
        result: CallingEventType.edu,
        plans: [CallingEventType.edu, CallingEventType.edu_first],
        taskPrefix: 'Обучение:',
        count: Field.ork_edu_count,
        last: { name: Field.ork_last_edu_name, date: Field.ork_last_edu_date },
        next: { name: Field.ork_next_edu_name, date: Field.ork_next_edu_date },
    },
];

/** Имя поля компании в Битриксе; поля нет на портале — `null`. */
export const clientFieldName = (
    portal: PortalModel,
    code: Field,
): string | null => {
    const field = portal.getCompanyFieldByCode(code);
    return field ? portal.getFieldBitrixId(field) : null;
};

/** Считает новые значения полей компании по отчёту и её текущей карточке. */
export class ClientFieldsBuilder {
    constructor(
        private readonly ctx: CallEventContext,
        private readonly company: IBXCompany,
        private readonly tasks: readonly OpenTask[],
    ) {}

    /** Запись этого события уже есть в истории компании. */
    get isApplied(): boolean {
        return this.history().includes(this.historyEntry());
    }

    /**
     * Исходящих коммуникаций за месяц — сколько в карточке сейчас. Последний
     * звонок был в прошлом месяце — счёт начинается заново.
     */
    get factCount(): number {
        const lastCall = this.current(Field.ork_last_call_date);
        return isSameMonth(lastCall, this.ctx.receivedAt)
            ? this.count(Field.ork_communication_fact_count)
            : 0;
    }

    build(): ClientFields {
        const [nextTask] = this.tasks;
        const nextCallName = this.current(Field.ork_next_call_name);
        const calls: ClientFields = {
            [Field.ork_last_history]: [
                this.historyEntry(),
                ...this.history(),
            ].slice(0, HISTORY_LIMIT),
            [Field.ork_next_call_name]: nextTask?.title ?? '',
            [Field.ork_next_call_date]: deadlineText(nextTask),
            [Field.ork_last_call_name]:
                typeof nextCallName === 'string' ? nextCallName : '',
            [Field.ork_last_call_date]: this.now(),
            [Field.ork_communication_fact_count]:
                this.factCount +
                (this.ctx.isNewTask ? 1 : 0) +
                this.ctx.spontaneous.length,
        };
        return TOPICS.reduce(
            (fields, topic) => ({ ...fields, ...this.topic(topic) }),
            calls,
        );
    }

    private topic(topic: ClientTopic): ClientFields {
        const { report, plan, deadline } = this.ctx;
        const unplanned = report.spontaneous?.map(({ code }) => code) ?? [];
        const isDone =
            report.results[topic.result] || unplanned.includes(topic.result);
        const nextTask = this.tasks.find(({ title }) =>
            title.startsWith(topic.taskPrefix),
        );
        return {
            ...(isDone && {
                [topic.count]: this.count(topic.count) + 1,
                [topic.last.name]: report.description,
                [topic.last.date]: this.now(),
                [topic.next.name]:
                    nextTask?.title.slice(topic.taskPrefix.length).trim() ?? '',
                [topic.next.date]: deadlineText(nextTask),
            }),
            ...(deadline &&
                topic.plans.includes(plan.type.current.code) && {
                    [topic.next.name]: plan.name,
                    [topic.next.date]: deadline.toCrmDateTime(),
                }),
        };
    }

    private historyEntry(): string {
        const [day, time] = this.now().split(' ');
        return toMultiFieldEntryLines(
            `${day} в ${time}\n${this.ctx.report.description}`,
        );
    }

    private history(): string[] {
        const value = this.current(Field.ork_last_history);
        // Пустое множественное поле Битрикс отдаёт как false.
        return Array.isArray(value)
            ? value.map(entry => toMultiFieldEntryLines(String(entry)))
            : [];
    }

    private count(code: Field): number {
        return Number(this.current(code)) || 0;
    }

    private current(code: Field): unknown {
        const name = clientFieldName(this.ctx.portal, code);
        return name ? this.company[name] : undefined;
    }

    private now(): string {
        return toShortDateTime(this.ctx.receivedAt);
    }
}
