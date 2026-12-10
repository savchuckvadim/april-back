import { timelineLink, timelineText } from '@lib/bitrix/consts/timeline.consts';
import {
    eventDonePhrase,
    eventFailPhrase,
    eventMovedPhrase,
    eventPlanPhrase,
    eventTypeName,
} from '../../types/event-report.event-codes';
import { actingManagerEmployeeLabel } from '../acting-manager/acting-manager.mark';
import {
    ITimelineCard,
    ITimelineContact,
    timelineLinkLines,
} from './event-report-timeline.links';

export type {
    ITimelineCard,
    ITimelineContact,
} from './event-report-timeline.links';

/** Кто отчитался за сотрудника: подпись строки + ссылка на профиль. */
export interface ITimelineActingManager {
    id: number;
    name: string;
    /** «Отчитался руководитель» / «Отчёт отправил». */
    label: string;
    profileUrl: string;
    /** Кому руководитель назначил следующий шаг; нет — строки не будет. */
    employee?: ITimelineLinkedUser | null;
}

export interface ITimelineLinkedUser {
    name: string;
    profileUrl: string;
}

/** Чем закончилась работа с клиентом; null — работа продолжается. */
export type TimelineOutcome = 'success' | 'fail' | 'notCa';

/**
 * Всё, из чего складывается запись таймлайна одного отчёта. Плоские данные
 * без контекста и без Bitrix — форматтер тестируется без портала, а сборкой
 * занимается {@link EventReportTimelineService}.
 */
export interface IEventReportTimelineSource {
    domain: string;
    /**
     * Дата отправки отчёта — «15 сентября 2026». В текст записи НЕ пишется:
     * у записи таймлайна своя дата. Нужна только чтобы отсеять автоназвание
     * события «от 15 сентября 2026» — это та же дата, а не название.
     */
    happenedAt: string;
    /** Тип события ОТЧЁТА; null — отчёта по событию нет (чистый план). */
    reportEventType: string | null;
    /** Название события отчёта, которое ввёл менеджер. */
    reportEventName: string;
    /** Событие состоялось (результативный отчёт). */
    isResult: boolean;
    /** Контакт, с которым говорили. */
    reportContact: ITimelineContact | null;
    /** Тип события ПЛАНА; null — следующий шаг не назначен. */
    planEventType: string | null;
    planEventName: string;
    /** Срок следующего шага — «23 сентября 2026, 16:20»; null — срока нет. */
    planAt: string | null;
    /** ПЕРЕНОС: событие то же, просто уехало на другой срок. */
    isExpired: boolean;
    /** Контакт, на который назначен следующий шаг. */
    planContact: ITimelineContact | null;
    /** Презентация проведена ВНЕ плана (спонтанная). */
    isUnplannedPresentation: boolean;
    /** Комментарий менеджера из отчёта. */
    comment: string;
    /** Итог работы; null — работа продолжается. */
    outcome: TimelineOutcome | null;
    /** Карточки клиента: основная сделка, компания, заявка. */
    cards: readonly ITimelineCard[];
    /** Режим руководителя; null/undefined — обычный отчёт. */
    actingManager?: ITimelineActingManager | null;
    /**
     * Пометка подразделения перед первой строкой события («ТМЦ Следующий
     * шаг…», без плана — «ТМЦ Звонок совершён…») — как писал легаси-хук ТМЦ.
     * Пусто — отчёт отдела продаж, без пометки.
     */
    departmentMarker?: string | null;
}

const OUTCOME_TITLE: Record<TimelineOutcome, string> = {
    success: 'Продажа',
    fail: 'Отказ',
    notCa: 'Отказ — не целевой клиент',
};

/**
 * ЗАПИСЬ ТАЙМЛАЙНА ОСНОВНОГО ПОТОКА ОТЧЁТА — то, что менеджер и руководитель
 * видят в карточке клиента после каждой отправки.
 *
 * Формат (решение владельца 10.12.2026; строки без данных не рендерятся):
 *
 *   договорились созвониться после совета директоров      ← 1. комментарий
 *   Следующий шаг: Запланирован Звонок по решению          ← 2. план
 *     «Созвон по договору» на 23 сентября 2026, 16:20
 *   Презентация проведена: Разбор договора                 ← 3. остальное
 *   Отчитался руководитель: <a …>Сидоров</a>
 *   Дополнительно: проведена спонтанная презентация
 *   Итог работы: Продажа
 *   Сделка: <a …>ООО «Ромашка» — СПС</a>                   ← 4. связи
 *   Компания: <a …>ООО «Ромашка»</a>
 *   Заявка: <a …>Заявка с сайта</a>
 *   Контакт отчёта: <a …>Иванов Иван</a>
 *   Контакт следующего шага: <a …>Петров Пётр</a>
 *
 * Правила, из-за которых формат именно такой:
 *  - ДАТЫ ОТПРАВКИ НЕТ: ни заголовком, ни автоназванием события «от <дата
 *    отчёта>» — дату показывает сама запись таймлайна. Срок следующего
 *    шага остаётся: это дата другого события;
 *  - комментарий менеджера — основной текст, без подписи «Комментарий:»;
 *    нет комментария — запись начинается со следующего шага (или с того,
 *    что есть), без пустых строк;
 *  - РАЗМЕТКА HTML, не BB-код: `[URL=…]` таймлайн карточки показывает сырым
 *    текстом (см. `@lib/bitrix/consts/timeline.consts`);
 *  - ПЕРЕНОС ≠ ПЛАН: при переносе событие не выбирают заново, поэтому
 *    строка читается «Перенесён Звонок на …», а не «Запланирован»;
 *  - переносы строк — обычные `\n`: к batch-проводу запись готовит
 *    транспорт (`toTimelineComment`), и экранировать дважды нельзя.
 */
export const buildEventReportTimelineComment = (
    src: IEventReportTimelineSource,
): string => {
    // Пометка подразделения — ровно один раз, на первой строке события
    // (следующий шаг, а без него — отчёт). Порядок вызовов = порядок строк.
    const marked = markerOnce(src.departmentMarker);
    const comment = src.comment?.trim() ?? '';
    const next = nextStepLine(src);
    const done = doneLine(src);

    return [
        comment ? timelineText(comment) : '',
        next ? timelineText(marked(next)) : '',
        done ? timelineText(marked(done)) : '',
        ...actingManagerLines(src.actingManager),
        src.isUnplannedPresentation
            ? 'Дополнительно: проведена спонтанная презентация'
            : '',
        src.outcome ? `Итог работы: ${OUTCOME_TITLE[src.outcome]}` : '',
        ...timelineLinkLines(src.domain, src.cards, {
            report: src.reportContact,
            // Контакт плана без следующего шага ни о чём не говорит.
            plan: next ? src.planContact : null,
        }),
    ]
        .filter(Boolean)
        .join('\n');
};

/** Кто отчитался за сотрудника и кому назначен шаг; обычный отчёт — []. */
const actingManagerLines = (
    acting: ITimelineActingManager | null | undefined,
): string[] => {
    if (!acting) return [];
    const lines = [
        `${timelineText(acting.label)}: ${timelineLink(acting.profileUrl, acting.name)}`,
    ];
    if (acting.employee) {
        lines.push(
            `${timelineText(actingManagerEmployeeLabel())}: ${timelineLink(
                acting.employee.profileUrl,
                acting.employee.name,
            )}`,
        );
    }
    return lines;
};

/**
 * Префикс подразделения для ОДНОЙ строки: первая строка события получает
 * «ТМЦ …», остальные идут как есть. Пустая пометка — строки не меняются.
 */
const markerOnce = (
    marker: string | null | undefined,
): ((line: string) => string) => {
    const prefix = marker?.trim() ?? '';
    let used = false;
    return (line: string): string => {
        if (!prefix || used) return line;
        used = true;
        return `${prefix} ${line}`;
    };
};

/** «Презентация проведена: Разбор договора»; '' — события отчёта не было. */
const doneLine = (src: IEventReportTimelineSource): string => {
    if (!src.reportEventType) return '';
    const phrase = src.isResult
        ? eventDonePhrase(src.reportEventType)
        : eventFailPhrase(src.reportEventType);
    const name = meaningfulEventName(
        src.reportEventName,
        src.reportEventType,
        src.happenedAt,
    );
    return name ? `${phrase}: ${name}` : phrase;
};

/**
 * «Следующий шаг: <тип> «<название>» на <срок>»; '' — шага нет.
 * Порядок частей — тип, название, срок (решение владельца 10.12.2026).
 */
const nextStepLine = (src: IEventReportTimelineSource): string => {
    // При переносе тип плана менеджер не выбирает заново — событие остаётся
    // тем же, и берётся оно с отчёта.
    const type =
        src.planEventType ?? (src.isExpired ? src.reportEventType : null);
    if (!type) return '';
    const phrase = src.isExpired
        ? eventMovedPhrase(type)
        : eventPlanPhrase(type);
    const name = meaningfulEventName(src.planEventName, type, src.happenedAt);
    const title = name ? ` «${name}»` : '';
    const when = src.planAt ? ` на ${src.planAt}` : '';
    return `Следующий шаг: ${phrase}${title}${when}`;
};

/**
 * Название события, если оно добавляет смысл. Отсеиваются:
 *  - название, равное типу («Презентация проведена: Презентация» выглядит
 *    сбоем, а не записью);
 *  - автоназвание «от <дата отчёта>» — это дата отправки, а её показывает
 *    сама запись таймлайна.
 */
const meaningfulEventName = (
    name: string,
    type: string,
    reportDate: string,
): string => {
    const trimmed = name?.trim() ?? '';
    if (!trimmed) return '';
    const normalized = trimmed.toLowerCase();
    if (normalized === eventTypeName(type).toLowerCase()) return '';
    if (reportDate && normalized === reportDateName(reportDate)) return '';
    return trimmed;
};

/** Автоназвание события датой отчёта: «от 09 декабря 2026». */
const reportDateName = (reportDate: string): string =>
    `от ${reportDate.trim()}`.toLowerCase();
