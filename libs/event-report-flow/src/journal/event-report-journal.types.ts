import { EnumEventFlowStatus } from '../status/event-flow-operation.dto';
import { EventFlowSubject } from '../subject-lock/event-flow-subject';

/** Шаг ядра отчёта, на котором Битрикс не выполнил пачку. */
export const EVENT_REPORT_FAILURE_STAGE = {
    /** Чтение карточек перед записью: в Битрикс ещё ничего не ушло. */
    read: 'read',
    /** Основная пачка записи: часть команд Битрикс мог успеть выполнить. */
    write: 'write',
} as const;

export type EventReportFailureStage =
    (typeof EVENT_REPORT_FAILURE_STAGE)[keyof typeof EVENT_REPORT_FAILURE_STAGE];

export const EVENT_REPORT_FAILURE_STAGES = [
    EVENT_REPORT_FAILURE_STAGE.read,
    EVENT_REPORT_FAILURE_STAGE.write,
] as const satisfies readonly EventReportFailureStage[];

/** Этап сбоя словами — для списка «Отчёты с ошибкой». */
export const EVENT_REPORT_FAILURE_STAGE_LABEL: Readonly<
    Record<EventReportFailureStage, string>
> = {
    read: 'Не прочитали карточки — ничего не записано',
    write: 'Не подтверждена запись — часть могла сохраниться',
};

/** Откуда пришёл повтор упавшего отчёта. */
export const EVENT_REPORT_RETRY_SOURCE = {
    /** Кнопка «Повторить» во фрейме «Звонков» (тот же operationId). */
    front: 'front',
    /** «Повторить» в админке. */
    admin: 'admin',
} as const;

export type EventReportRetrySource =
    (typeof EVENT_REPORT_RETRY_SOURCE)[keyof typeof EVENT_REPORT_RETRY_SOURCE];

export const EVENT_REPORT_RETRY_SOURCES = [
    EVENT_REPORT_RETRY_SOURCE.front,
    EVENT_REPORT_RETRY_SOURCE.admin,
] as const satisfies readonly EventReportRetrySource[];

/** Человек из отчёта: id сотрудника Битрикса и имя, если отчёт его нёс. */
export interface EventReportJournalPerson {
    id: number;
    name: string | null;
}

/** Кто отправил отчёт. */
export interface EventReportJournalSender {
    /** Сотрудник, от чьего имени отчёт (ответственный плана). */
    employeeId: number | null;
    /** Автор плана — кто отправил отчёт из фрейма. */
    authorId: number | null;
    /** Руководитель, отправивший отчёт за сотрудника. */
    actingManager: EventReportJournalPerson | null;
    /** Суперпользователь April в режиме «работать как». */
    impersonatedBy: EventReportJournalPerson | null;
}

/** По кому отчёт: клиент и закрываемое дело. */
export interface EventReportJournalClient {
    companyId: number | null;
    dealId: number | null;
    leadId: number | null;
    taskId: number | null;
    /** Название дела, как его видел менеджер. */
    taskTitle: string | null;
}

/** Контакт отчёта или плана. */
export interface EventReportJournalContact {
    id: number | null;
    name: string | null;
    phones: string[];
}

/** Следующий шаг, который назначил менеджер. */
export interface EventReportJournalPlan {
    /** Тип события словами («Тёплый звонок», «Презентация»). */
    type: string | null;
    name: string | null;
    /** Срок, как его прислал фрейм. */
    deadline: string | null;
    responsibleId: number | null;
    contact: EventReportJournalContact | null;
}

/**
 * Что выбрал менеджер — словами, чтобы отчёт можно было восстановить руками
 * без разбора DTO.
 */
export interface EventReportJournalSummary {
    /** Итог разговора: «Результативный», «Нерезультативный: Занято». */
    result: string | null;
    /** Статус работы: «В работе», «Отказ», «Продажа», «Отложено». */
    workStatus: string | null;
    /** Тип отказа — только у отказа. */
    failType: string | null;
    /** Причина отказа — только у отказа. */
    failReason: string | null;
    /** Комментарий менеджера к отчёту. */
    comment: string | null;
    /** С кем говорили. */
    contact: EventReportJournalContact | null;
    /** Следующий шаг; null — план не назначался. */
    plan: EventReportJournalPlan | null;
    presentationDone: boolean;
    unplannedPresentation: boolean;
    /** Режим отдела («Менеджер ТМЦ»); null — обычный отчёт ОП. */
    department: string | null;
}

/**
 * Запись журнала при приёме отчёта — собирает event-sales из своего DTO.
 * `dto` — тело отчёта целиком (без секретов): по нему «Повторить» ставит
 * отчёт заново, а «Дослать KPI» собирает строки.
 */
export interface EventReportJournalDraft {
    domain: string;
    operationId: string;
    receivedAt: string;
    dto: Record<string, unknown>;
    sender: EventReportJournalSender;
    client: EventReportJournalClient;
    summary: EventReportJournalSummary;
    /** Предмет замка дела; null — отчёт дело не занимает. */
    lockSubject: EventFlowSubject | null;
}

/** Итог последней попытки отчёта. */
export interface EventReportJournalOutcome {
    status: EnumEventFlowStatus;
    /** Когда итог сменился. */
    at: string;
    /** Когда воркер взял попытку в работу — от него считается дата событий KPI. */
    startedAt: string | null;
}

/** Последний сбой отчёта. */
export interface EventReportJournalFailure {
    at: string;
    /** Шаг ядра; null — сбой не Битрикса на ядре (очередь, данные). */
    stage: EventReportFailureStage | null;
    /** Что увидел менеджер. */
    screen: string;
    /** Техническая причина. */
    journal: string;
}

/** Повтор упавшего отчёта. */
export interface EventReportJournalRetry {
    at: string;
    source: EventReportRetrySource;
    /** Кто повторил (логин админки); null — фрейм, сотрудник тот же. */
    by: string | null;
}

export interface EventReportJournalEntry extends EventReportJournalDraft {
    outcome: EventReportJournalOutcome;
    lastFailure: EventReportJournalFailure | null;
    retries: EventReportJournalRetry[];
}
