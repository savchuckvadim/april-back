/**
 * «Дослать KPI» по журналу отчёта: строки «ОП KPI» и «ОП История» по
 * сохранённому отчёту, ничего больше. Два шага — предпросмотр (ничего не
 * пишет) и запись (только с подтверждением). Считает и пишет воркер
 * event-sales (там сборщик строк отчёта), админка ставит задание и читает
 * состояние.
 */
export const KPI_RESEND_MODE = {
    preview: 'preview',
    write: 'write',
} as const;

export type KpiResendMode =
    (typeof KPI_RESEND_MODE)[keyof typeof KPI_RESEND_MODE];

export const KPI_RESEND_MODES = [
    KPI_RESEND_MODE.preview,
    KPI_RESEND_MODE.write,
] as const satisfies readonly KpiResendMode[];

export const KPI_RESEND_STATUS = {
    queued: 'queued',
    running: 'running',
    done: 'done',
    failed: 'failed',
} as const;

export type KpiResendStatus =
    (typeof KPI_RESEND_STATUS)[keyof typeof KPI_RESEND_STATUS];

export const KPI_RESEND_STATUSES = [
    KPI_RESEND_STATUS.queued,
    KPI_RESEND_STATUS.running,
    KPI_RESEND_STATUS.done,
    KPI_RESEND_STATUS.failed,
] as const satisfies readonly KpiResendStatus[];

/** Что строка значит для записи. */
export const KPI_RESEND_ROW_ACTION = {
    /** Строки с этим кодом нет — запись её создаст. */
    add: 'add',
    /** Строка с этим кодом уже есть — пропуск. */
    exists: 'exists',
    /** Записана этим запуском. */
    written: 'written',
    /** Битрикс отклонил команду строки. */
    rejected: 'rejected',
} as const;

export type KpiResendRowAction =
    (typeof KPI_RESEND_ROW_ACTION)[keyof typeof KPI_RESEND_ROW_ACTION];

export const KPI_RESEND_ROW_ACTIONS = [
    KPI_RESEND_ROW_ACTION.add,
    KPI_RESEND_ROW_ACTION.exists,
    KPI_RESEND_ROW_ACTION.written,
    KPI_RESEND_ROW_ACTION.rejected,
] as const satisfies readonly KpiResendRowAction[];

/** Джоб воркеру event-sales. */
export interface KpiResendJobData {
    domain: string;
    operationId: string;
    mode: KpiResendMode;
    requestedBy: string | null;
}

/**
 * Id джоба — один на отчёт и шаг: пока джоб ждёт или идёт, второе нажатие
 * Bull не добавит (после завершения джоб удаляется, id снова свободен).
 */
export const kpiResendJobId = (
    domain: string,
    operationId: string,
    mode: KpiResendMode,
): string => `${domain}:${operationId}:kpi-${mode}`;

/** Строка, которую собрал отчёт. */
export interface KpiResendRow {
    /** Тип списка: `kpi` («ОП KPI») или `history` («ОП История»). */
    list: string;
    /** Сценарий записи отчёта (report, plan, final…). */
    scenario: string | null;
    name: string;
    /** Дата события строки, как она уйдёт в список. */
    eventDate: string | null;
    /** Код элемента (ELEMENT_CODE). */
    code: string;
    action: KpiResendRowAction;
    /** Id строки в списке: уже существующей или записанной сейчас. */
    elementId: number | null;
    /** Почему Битрикс отклонил строку; null — не отклонял. */
    error: string | null;
}

/** Строка списка рядом по времени — возможно, её записал сам отчёт. */
export interface KpiResendNearbyRow {
    list: string;
    elementId: number;
    name: string;
    eventDate: string | null;
    code: string | null;
}

export interface KpiResendResult {
    mode: KpiResendMode;
    /** Момент события отчёта (взят в работу воркером), ISO. */
    eventAt: string;
    /** Привязка, по которой искали строки рядом (`CO_187019`); null — нет. */
    link: string | null;
    rows: KpiResendRow[];
    /** Сколько строк запишет запись (предпросмотр) или записала (запись). */
    toWrite: number;
    /** Сколько строк с этими кодами уже есть. */
    existing: number;
    /** Строки списков по той же привязке ±10 минут от события. */
    nearby: KpiResendNearbyRow[];
    /** Предупреждения словами (нет основной сделки, нет списка…). */
    warnings: string[];
}

export interface KpiResendState {
    domain: string;
    operationId: string;
    mode: KpiResendMode;
    status: KpiResendStatus;
    requestedBy: string | null;
    updatedAt: string;
    /** Причина отказа словами; null — ошибки нет. */
    error: string | null;
    /** Техническая причина — для разбора. */
    errorDetail: string | null;
    result: KpiResendResult | null;
}
