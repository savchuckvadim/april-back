import { timelineText } from '@lib/bitrix/consts/timeline.consts';
import { normalizeCallingEventType } from '../types/calling-event.enum';
import { CallEventContext } from './call-event.context';
import { toShortDateTime } from './service-dates.util';

/**
 * Человекочитаемый итог коммуникации для timeline Bitrix (сделка + компания).
 * Формулировки склоняются по типу события таблицей, спонтанные действия
 * выводятся одной группой «⚡ Спонтанно: …» без пары «запланирован и сразу
 * отработан».
 */

const COMPLETED: Readonly<Record<string, string>> = Object.freeze({
    edu: '🎓 Проведено обучение',
    edu_first: '🎓 Проведено первичное обучение',
    presentation: '🖥️ Проведена презентация',
    signal: '🛎️ Отработан сервисный сигнал',
    fail_work: '🛡️ Обработана угроза отказа',
});

const PLANNED: Readonly<Record<string, string>> = Object.freeze({
    edu: '🎓 Запланировано обучение',
    edu_first: '🎓 Запланировано первичное обучение',
    presentation: '🖥️ Запланирована презентация',
    signal: '🛎️ Запланирован сервисный сигнал',
    fail_work: '🛡️ Запланирована обработка угрозы отказа',
});

/** Что стало с текущей задачей. */
const taskPhrase = ({
    task,
    isNoResult,
    deadline,
}: CallEventContext): string[] => {
    if (!task) return [];
    const { type, eventType } = task;
    if (!isNoResult) {
        return [
            COMPLETED[normalizeCallingEventType(eventType)] ??
                `📞 Выполнен звонок: ${type}`,
        ];
    }
    return [
        deadline
            ? `↪️ Перенос: ${type} → 📅 ${toShortDateTime(deadline)}`
            : `❌ Не состоялся: ${type}`,
    ];
};

/** Что запланировано дальше. */
const planPhrase = ({
    plan,
    isNewTask,
    deadline,
}: CallEventContext): string[] => {
    if (!isNewTask || !deadline) return [];
    const { code, name } = plan.type.current;
    const phrase =
        PLANNED[normalizeCallingEventType(code)] ??
        `📞 Запланирован звонок: ${name}`;
    return [`${phrase} — 📅 ${toShortDateTime(deadline)}`];
};

/** Текст комментария в таймлайн; писать нечего — `null`. */
export const buildTimelineText = (ctx: CallEventContext): string | null => {
    const lines = [...taskPhrase(ctx), ...planPhrase(ctx)];
    const { spontaneous, receivedAt, report } = ctx;
    if (!lines.length && !spontaneous.length) return null;

    const parts = [
        `🗂 Итог коммуникации — ${toShortDateTime(receivedAt)}`,
        '',
        ...lines,
    ];
    if (spontaneous.length) {
        // в столбик, а не через запятую — иначе в карточке сливаются в строку
        parts.push(
            '⚡ Спонтанно:',
            ...spontaneous.map(({ name }) => `— ${name}`),
        );
    }
    if (report.description) {
        parts.push('', '💬 Комментарий менеджера:', report.description);
    }
    return timelineText(parts.join('\n'));
};
