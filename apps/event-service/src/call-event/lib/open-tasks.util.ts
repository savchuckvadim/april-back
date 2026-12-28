import { BitrixDateTime, ETimeZone } from '@lib/shared/lib/date';
import { toShortDateTime } from './service-dates.util';

/** Открытая задача компании. */
export interface OpenTask {
    title: string;
    /** `null` — задача без срока. */
    deadline: BitrixDateTime | null;
}

/** Задача в ответе Битрикса: нужны только название и срок. */
interface TaskRow {
    title?: string;
    deadline?: string | null;
}

const dueAt = ({ deadline }: OpenTask): number =>
    deadline?.toDayjs().valueOf() ?? Number.MAX_SAFE_INTEGER;

/** Задачи по возрастанию срока, задачи без срока — в конце. */
export const toOpenTasks = (
    rows: readonly TaskRow[],
    timezone: ETimeZone,
): OpenTask[] =>
    rows
        .map(({ title, deadline }) => ({
            title: title ?? '',
            deadline: BitrixDateTime.fromBitrixField(deadline, timezone),
        }))
        .sort((a, b) => dueAt(a) - dueAt(b));

/** Срок задачи для строкового поля; задачи или срока нет — пусто. */
export const deadlineText = (task: OpenTask | undefined): string =>
    task?.deadline ? toShortDateTime(task.deadline) : '';
