import {
    crmCardUrl,
    timelineBold,
    timelineLink,
} from '@lib/bitrix/consts/timeline.consts';
import type { PozvonDeal } from './pozvon-decision';
import {
    emptyTails,
    hasTails,
    PozvonTails,
    tailsSummary,
} from './pozvon-tails';

/** Что прозвон сделал с одним клиентом — вход записей и уведомлений. */
export interface PozvonNoticeItem {
    key: string;
    /** 0 — клиент без компании: запись уходит в сделку. */
    companyId: number;
    action: 'send' | 'restart';
    /** Сделка, которую ведёт робот; 0 — в прозвон не ушла. */
    dealId: number;
    /** Основная до запуска: по ней видно, у кого забрали; новая — null. */
    baseDeal: PozvonDeal | null;
    /** Лишние основные, закрытые в «Дубль». */
    duplicates: PozvonDeal[];
    /** Хвосты, которые действительно закрылись. */
    closed: PozvonTails;
}

/** Работа сотрудника, которую забрал прозвон, — по всем клиентам прогона. */
export interface PozvonOwnerLoss {
    userId: number;
    /** Клиенты: компания, а без компании — сделка. */
    clients: { companyId: number; dealId: number }[];
    closed: PozvonTails;
}

/** Ссылок в одном сообщении; дальше — «и ещё N». */
const LINKS_LIMIT = 10;

/**
 * Запись в ленту: что прозвон сделал и что закрыл. HTML — таймлайн BB-код
 * не разбирает (`timeline.consts`). Перезапуск, который ничего не закрыл, в
 * ленту не пишем: «перезапустить всех» забил бы её повторами.
 */
export const pozvonTimelineLines = (
    domain: string,
    item: PozvonNoticeItem,
): string[] => {
    const summary = tailsSummary(item.closed);
    const quiet = !summary && !item.duplicates.length;
    if (quiet && (item.action === 'restart' || !item.dealId)) return [];
    const dealLink = (id: number): string =>
        timelineLink(crmCardUrl(domain, 'deal', id), `#${id}`);
    const closedDeals = item.closed.deals.map(deal => deal.dealId);
    return [
        timelineBold(
            !item.dealId
                ? 'Прозвон: прежняя работа закрыта, но в прозвон сделка не ушла'
                : item.action === 'send'
                  ? 'Прозвон: клиент передан роботу автодозвона'
                  : 'Прозвон: робот автодозвона перезапущен',
        ),
        item.dealId ? `Сделка: ${dealLink(item.dealId)}.` : '',
        summary ? `Закрыто: ${summary}.` : '',
        closedDeals.length
            ? `Закрытые сделки: ${links(closedDeals.map(dealLink))}.`
            : '',
        item.duplicates.length
            ? `Лишние основные — в «Дубль»: ${links(item.duplicates.map(deal => dealLink(deal.dealId)))}.`
            : '',
    ].filter(Boolean);
};

/** * У кого что забрали: прежний ответственный основной (если это не бот) и
 * все, чья открытая работа закрылась. Бот не задан — ответственный сделки
 * не менялся, и «клиента забрали» было бы неправдой. По одному итогу на сотрудника за
 * прогон — «перезапустить всех» иначе прислал бы десятки уведомлений.
 */
export const pozvonOwnerLosses = (
    items: readonly PozvonNoticeItem[],
    botUserIds: readonly number[],
): PozvonOwnerLoss[] => {
    const losses = new Map<number, PozvonOwnerLoss>();
    const bots = new Set(botUserIds);
    for (const item of items) {
        // Сделка не ушла — «звонит робот» было бы неправдой: повторит
        // подстраховка, и уведомление уйдёт с ней.
        if (!item.dealId) continue;
        const of = (userId: number): PozvonOwnerLoss | null => {
            if (!userId || bots.has(userId)) return null;
            const loss = losses.get(userId) ?? {
                userId,
                clients: [],
                closed: emptyTails(),
            };
            losses.set(userId, loss);
            const { companyId, dealId } = item;
            const known = loss.clients.some(client =>
                companyId
                    ? client.companyId === companyId
                    : client.dealId === dealId,
            );
            if (!known) loss.clients.push({ companyId, dealId });
            return loss;
        };
        if (item.baseDeal && bots.size) of(item.baseDeal.responsibleId);
        for (const deal of item.duplicates) of(deal.responsibleId);
        for (const deal of item.closed.deals) {
            of(deal.responsibleId)?.closed.deals.push(deal);
        }
        for (const task of item.closed.tasks) {
            of(task.responsibleId)?.closed.tasks.push(task);
        }
        for (const element of item.closed.elements) {
            of(element.responsibleId)?.closed.elements.push(element);
        }
    }
    return [...losses.values()];
};

/**
 * Уведомление сотруднику. BB-код: `im.notify` разбирает его, а не HTML.
 * `titles` — названия компаний; не прочитались — номер.
 */
export const pozvonPushMessage = (
    domain: string,
    loss: PozvonOwnerLoss,
    titles: ReadonlyMap<number, string>,
): string => {
    const many = loss.clients.length > 1;
    const clients = loss.clients.map(({ companyId, dealId }) =>
        companyId
            ? pushLink(
                  crmCardUrl(domain, 'company', companyId),
                  bbText(titles.get(companyId)) || `Компания #${companyId}`,
              )
            : pushLink(crmCardUrl(domain, 'deal', dealId), `Сделка #${dealId}`),
    );
    return [
        many
            ? `[B]Ваших клиентов забрал прозвон: ${loss.clients.length}[/B]`
            : '[B]Вашего клиента забрал прозвон[/B]',
        `${links(clients)}.`,
        hasTails(loss.closed)
            ? `Закрыта ваша работа: ${tailsSummary(loss.closed)}.`
            : '',
        `Дальше ${many ? 'им' : 'ему'} звонит робот автодозвона.`,
    ]
        .filter(Boolean)
        .join('\n');
};

const pushLink = (url: string, text: string): string =>
    `[URL=${url}]${text}[/URL]`;

/** Скобки в названии компании сломали бы BB-разметку. */
const bbText = (text: string | undefined): string =>
    (text ?? '').replace(/[[\]]/g, '').trim();

const links = (items: readonly string[]): string => {
    const rest = items.length - LINKS_LIMIT;
    return `${items.slice(0, LINKS_LIMIT).join(', ')}${rest > 0 ? ` и ещё ${rest}` : ''}`;
};
