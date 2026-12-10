import {
    crmCardUrl,
    timelineLinkLine,
} from '@lib/bitrix/consts/timeline.consts';

/** Контакт события: id + готовая подпись ссылки. */
export interface ITimelineContact {
    id: number;
    name: string;
}

/** Карточка, на которую ведёт ссылка «куда смотреть» внизу записи. */
export interface ITimelineCard {
    /** Раздел url: `deal` / `company` / `lead`. */
    section: string;
    /** Подпись строки: «Сделка», «Компания», «Заявка». */
    label: string;
    id: number;
    title: string;
}

/** Контакты записи: с кем говорили и на кого назначен следующий шаг. */
export interface ITimelineContacts {
    report: ITimelineContact | null;
    /** null — контакта плана нет либо следующего шага нет вовсе. */
    plan: ITimelineContact | null;
}

/** Подписи строк-контактов в блоке связей. */
export const TIMELINE_CONTACT_LABEL = {
    /** Контакт один (или один человек в обеих ролях). */
    single: 'Контакт',
    /** По кому отчитались — когда рядом есть другой контакт плана. */
    report: 'Контакт отчёта',
    /** На кого назначен следующий шаг — когда он другой, чем у отчёта. */
    plan: 'Контакт следующего шага',
} as const;

/**
 * БЛОК СВЯЗЕЙ — самый низ записи: карточки клиента (сделка, компания,
 * заявка), затем контакты. Строки-ссылки, без заголовка блока.
 */
export const timelineLinkLines = (
    domain: string,
    cards: readonly ITimelineCard[],
    contacts: ITimelineContacts,
): string[] => [
    ...cards.map(card =>
        timelineLinkLine(
            card.label,
            crmCardUrl(domain, card.section, card.id),
            card.title,
        ),
    ),
    ...contactLines(domain, contacts),
];

/**
 * Контакты: два РАЗНЫХ человека подписываются ролями («Контакт отчёта» /
 * «Контакт следующего шага») — внизу записи место рядом со строкой события
 * больше не подсказывает роль. Один и тот же человек в обеих ролях
 * печатается ОДИН раз с подписью «Контакт»: повтор ссылки — шум.
 */
const contactLines = (
    domain: string,
    { report, plan }: ITimelineContacts,
): string[] => {
    const reportContact = withId(report);
    const planContact = withId(plan);
    const distinctPlan =
        planContact && planContact.id !== reportContact?.id
            ? planContact
            : null;

    if (reportContact && distinctPlan) {
        return [
            contactLine(domain, TIMELINE_CONTACT_LABEL.report, reportContact),
            contactLine(domain, TIMELINE_CONTACT_LABEL.plan, distinctPlan),
        ];
    }
    const only = reportContact ?? distinctPlan;
    return only
        ? [contactLine(domain, TIMELINE_CONTACT_LABEL.single, only)]
        : [];
};

/** Контакт без id ссылкой не станет — его в записи нет. */
const withId = (contact: ITimelineContact | null): ITimelineContact | null =>
    contact && contact.id ? contact : null;

/** «Контакт: <ссылка>»; без имени — честная подпись по id. */
const contactLine = (
    domain: string,
    label: string,
    contact: ITimelineContact,
): string =>
    timelineLinkLine(
        label,
        crmCardUrl(domain, 'contact', contact.id),
        contact.name || `контакт #${contact.id}`,
    );
