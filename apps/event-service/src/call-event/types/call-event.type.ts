import { CallingEventDto } from '../dto/calling-event.dto';

/** Шаги обработки, которые нельзя выполнить дважды. */
export enum CallEventStep {
    /** Задачи, таймлайн и строки «ОРК История». */
    report = 'report',
    /** Поля компании и сделки: счётчики растут с каждым событием. */
    clientFields = 'clientFields',
}

/**
 * Ход обработки. Хранится в задании очереди: повтор продолжает с того шага,
 * на котором событие остановилось, и не создаёт вторых задач и строк.
 */
export interface CallEventProgress {
    /** Начатые шаги: команды могли дойти, а ответ — потеряться. */
    started: CallEventStep[];
    /** Законченные шаги и строки сводки о них. */
    done: Partial<Record<CallEventStep, string[]>>;
}

/** Событие звонка в работе. */
export interface CallEvent {
    dto: CallingEventDto;
    /** Ключ события — из него строятся коды строк «ОРК История». */
    key: string;
    /** Когда менеджер отправил отчёт. Повтор эту дату не сдвигает. */
    receivedAt: Date;
    progress: CallEventProgress;
    save(progress: CallEventProgress): Promise<void>;
}
