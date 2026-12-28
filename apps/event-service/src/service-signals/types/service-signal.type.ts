import { SignalImportance } from '../consts/signal-importance.const';

/** Задача группы сигналов, как её отдаёт `tasks.task.list`. */
export interface SignalTaskRow {
    id: number | string;
    title?: string;
    description?: string | null;
    createdDate?: string;
    deadline?: string | null;
    priority?: number | string;
    responsibleId?: number | string;
    /** Без привязок Битрикс отдаёт `false`. */
    ufCrmTask?: string[] | false;
}

/** Сервисный сигнал, разобранный из задачи. */
export interface ServiceSignal {
    taskId: number;
    /** Номер сигнала — число в скобках в начале названия задачи. */
    number: string;
    /** Название задачи целиком. */
    title: string;
    /** Вид сигнала: название без номера и комплекта. */
    name: string;
    /** Время создания задачи, ISO. */
    createdDate: string;
    /** Срок задачи, ISO; пусто — срока нет. */
    deadline: string;
    responsibleId: number;
    /** Привязки задачи к CRM: `CO_1`, `D_2`, `C_3`. */
    links: string[];
    companyId: number | null;
    /** Почта пользователя из описания, самая надёжная — первой. */
    emails: string[];
    importance: SignalImportance;
    /** Вида сигнала нет в справочнике — важность взята из приоритета задачи. */
    isNewName: boolean;
}

/** Сигнал с найденными контактом и сделкой. */
export interface LinkedSignal extends ServiceSignal {
    contactId: number | null;
    dealId: number | null;
    /** Почему связи не прочитаны или не записаны в задачу. */
    linkError?: string;
}

/** Сигнал, строку которого записать не удалось: повторит следующий запуск. */
export interface FailedSignal extends ServiceSignal {
    error: string;
}

/** Окно поиска задач по времени создания. */
export interface SignalWindow {
    from: Date;
    to: Date;
}
