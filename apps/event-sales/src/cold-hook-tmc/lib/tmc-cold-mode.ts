import { IBXDeal } from '@/modules/bitrix';
import {
    crmCardUrl,
    timelineBold,
    timelineLink,
} from '@lib/bitrix/consts/timeline.consts';
import { UserNameMap } from '../../shared/lead-request/user-name.resolver';
import { EnumColdCallForce } from '../../cold-hook-v2/dto/cold.dto';
import { ColdStartDecision } from '../../cold-hook-v2/lib/cold-force.decision';

/**
 * Холодный обзвон ТМЦ — чистые правила, без Bitrix и портала.
 *
 * ТМЦ обзванивает свободных клиентов и передаёт заявки отделу продаж,
 * поэтому обзвон заводит одну сделку в воронке ТМЦ, а сделок ОП не создаёт.
 * Когда клиент занят:
 *  - открыта «ОП Основная», чья угодно, — с клиентом работает отдел продаж:
 *    обзвон не ставится при любом `force`;
 *  - открытую сделку ТМЦ ведёт другой сотрудник либо она ушла дальше
 *    «Создан» (заявка подана, презентация назначена) — забрать её можно
 *    только с `force=Y`.
 *
 * Старый hook при `isTmc=Y` закрывал сделки отдела продаж без разбора —
 * это поведение не перенесено (29.12.2026).
 */

/** Сделка, из-за которой обзвон ТМЦ не ставится. */
export interface TmcBusyDeal {
    dealId: number;
    /** 0 — у сделки нет ответственного. */
    responsibleId: number;
}

type DealRow = Pick<
    IBXDeal,
    'ID' | 'ASSIGNED_BY_ID' | 'CATEGORY_ID' | 'STAGE_ID'
>;

export interface TmcBusyInput {
    force: EnumColdCallForce;
    responsibleId: number;
    /** Все открытые сделки клиента в наших воронках. */
    deals: readonly DealRow[];
    openBaseDeals: readonly DealRow[];
    /** Воронка ТМЦ и её стадия «Создан» в формате Битрикса. */
    tmc: { categoryId: string; stageId: string };
}

/** Сделки, мешающие обзвону ТМЦ, свежие первыми. Пусто — клиент свободен. */
export const findTmcBusyDeals = (input: TmcBusyInput): TmcBusyDeal[] => {
    const { force, responsibleId, deals, openBaseDeals, tmc } = input;
    const inTmcWork =
        force === EnumColdCallForce.Y
            ? []
            : deals.filter(
                  deal =>
                      String(deal.CATEGORY_ID) === tmc.categoryId &&
                      (Number(deal.ASSIGNED_BY_ID) !== responsibleId ||
                          deal.STAGE_ID !== tmc.stageId),
              );
    return [...openBaseDeals, ...inTmcWork]
        .map(deal => ({
            dealId: Number(deal.ID),
            responsibleId: Number(deal.ASSIGNED_BY_ID) || 0,
        }))
        .sort((a, b) => b.dealId - a.dealId);
};

/** Клиент свободен: закрываем старые хвосты и ставим обзвон. */
export const TMC_COLD_START_DECISION: ColdStartDecision = {
    mode: 'proceed',
    foreign: [],
    takenEntry: null,
    reason: 'клиент свободен — обзвон ТМЦ, сделок ОП не создаём',
};

const NOTE_TITLE = timelineBold('Холодный обзвон ТМЦ не поставлен');
/** Сколько сделок называем в пояснении; дальше — «и ещё N». */
const NOTE_DEALS_LIMIT = 5;

/** Запись в карточку запуска: клиент занят. */
export const buildTmcBusyNote = (input: {
    domain: string;
    deals: readonly TmcBusyDeal[];
    names: UserNameMap;
}): string => {
    const { domain, deals, names } = input;
    const shown = deals.slice(0, NOTE_DEALS_LIMIT).map(deal => {
        const owner = deal.responsibleId
            ? names[deal.responsibleId] || `сотрудник #${deal.responsibleId}`
            : 'без ответственного';
        const url = crmCardUrl(domain, 'deal', deal.dealId);
        return `${timelineLink(url, `#${deal.dealId}`)} — ${owner}`;
    });
    const rest = deals.length - shown.length;
    return [
        `${NOTE_TITLE}: клиент уже в работе.`,
        `Открытые сделки: ${shown.join('; ')}${rest > 0 ? ` и ещё ${rest}` : ''}.`,
        'Сделки и задачи клиента не изменены.',
    ].join('\n');
};

/** Запись в карточку запуска: на портале нет воронки ТМЦ. */
export const TMC_NOT_INSTALLED_NOTE = [
    `${NOTE_TITLE}: на портале не настроена воронка ТМЦ со стадией «Создан».`,
    'Сделки и задачи клиента не изменены.',
].join('\n');
