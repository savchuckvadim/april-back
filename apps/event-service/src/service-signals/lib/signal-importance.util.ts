import { ETaskPriority } from '@/modules/bitrix/domain/tasks/task/interface/task.interface';
import {
    SIGNAL_NAMES_BY_IMPORTANCE,
    SignalImportance,
} from '../consts/signal-importance.const';
import { toComparable } from './signal-text.util';

/** Длинные названия первыми: короткое бывает началом длинного. */
const CATALOG = Object.values(SignalImportance)
    .flatMap(importance =>
        SIGNAL_NAMES_BY_IMPORTANCE[importance].map(name => ({
            name: toComparable(name),
            importance,
        })),
    )
    .sort((a, b) => b.name.length - a.name.length);

/** Важность по справочнику; `null` — такого вида сигнала в нём нет. */
export const findImportance = (title: string): SignalImportance | null => {
    const text = toComparable(title);
    return CATALOG.find(({ name }) => text.includes(name))?.importance ?? null;
};

/** Важность нового вида сигнала — по приоритету задачи. */
export const importanceByPriority = (
    priority: number | string | undefined,
): SignalImportance =>
    Number(priority) === Number(ETaskPriority.HIGH)
        ? SignalImportance.important
        : SignalImportance.regular;
