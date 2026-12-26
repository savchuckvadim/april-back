import {
    CONNECTION_FLOW_STEP_TITLES,
    ConnectionFlowStatus,
    ConnectionFlowStep,
    ConnectionFlowStepCode,
} from './connection-flow.constants';

/** Москва без перехода на летнее время: UTC+3. */
const MOSCOW_OFFSET_MS = 3 * 60 * 60 * 1000;

const pad = (value: number): string => String(value).padStart(2, '0');

/**
 * Дата и время по Москве: «15.12.2026 10:05». Без Intl — текст не
 * зависит от ICU сервера.
 */
export function moscowDateTime(date: Date): string {
    const msk = new Date(date.getTime() + MOSCOW_OFFSET_MS);
    return `${pad(msk.getUTCDate())}.${pad(msk.getUTCMonth() + 1)}.${msk.getUTCFullYear()} ${pad(msk.getUTCHours())}:${pad(msk.getUTCMinutes())}`;
}

/** Шаг мастера с названием из справочника; клиента он не ждёт. */
export function flowStep(
    code: ConnectionFlowStepCode,
    status: ConnectionFlowStatus,
    summary: string,
    hint: string,
): ConnectionFlowStep {
    return {
        code,
        title: CONNECTION_FLOW_STEP_TITLES[code],
        status,
        summary,
        hint,
        waiting: false,
    };
}
