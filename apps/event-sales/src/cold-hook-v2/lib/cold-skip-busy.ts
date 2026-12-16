import { IBXDeal } from '@/modules/bitrix';
import {
    crmCardUrl,
    timelineBold,
    timelineLink,
} from '@lib/bitrix/consts/timeline.consts';
import { UserNameMap } from '../../shared/lead-request/user-name.resolver';
import { EnumColdCallSkipBusy } from '../dto/cold.dto';
import { IColdCallData } from '../type/cold-hook-silence.interface';

/**
 * Обход занятых клиентов (флаг хука `skipBusy=Y`, владелец 16.12.2026) —
 * чистые функции, без Bitrix и портала.
 *
 * alfacentr 16.12.2026: холодный обзвон поставили списком на 802 компании,
 * примерно у половины уже была открытая основная сделка — её забрали, а
 * рабочие задачи коллег закрыли. В режиме обхода клиент с открытой сделкой
 * «ОП Основная»
 * пропускается ЦЕЛИКОМ: обработчик ничего не закрывает, не создаёт и не
 * переназначает, в карточку запуска уходит пояснение.
 *
 * Чем отличается от `force=N` (`decideColdStart`): тот уступает только
 * ЧУЖОЙ основной, при своей идёт дальше, закрывает входную сделку с её
 * связями и шлёт владельцу «у вас попытались забрать». Здесь «занят» =
 * открытая основная у клиента есть — чья угодно, входная в том числе, — и
 * никому ничего не пишется.
 */

/** Открытая основная сделка, из-за которой клиент пропущен. */
export interface BusyBaseDeal {
    dealId: number;
    /** 0 — у сделки нет ответственного. */
    responsibleId: number;
}

/** Сколько сделок называем в пояснении; дальше — «и ещё N». */
const BUSY_DEALS_NOTE_LIMIT = 5;

const toId = (raw: unknown): number => {
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : 0;
};

/** Режим обхода включён только явным `Y`: нет флага — поведение прежнее. */
export const isSkipBusyColdCall = (
    data: Pick<IColdCallData, 'skipBusy'>,
): boolean => data.skipBusy === EnumColdCallSkipBusy.Y;

/**
 * Основные сделки, из-за которых клиента надо обойти, свежие первыми.
 * Пусто — обхода нет: режим выключен либо открытых основных у клиента нет.
 */
export const findBusyBaseDeals = (
    data: Pick<IColdCallData, 'skipBusy'>,
    openBaseDeals: readonly Pick<IBXDeal, 'ID' | 'ASSIGNED_BY_ID' | 'CLOSED'>[],
): BusyBaseDeal[] => {
    if (!isSkipBusyColdCall(data)) return [];
    return openBaseDeals
        .filter(deal => String(deal.CLOSED ?? 'N') !== 'Y')
        .map(deal => ({
            dealId: toId(deal.ID),
            responsibleId: toId(deal.ASSIGNED_BY_ID),
        }))
        .filter(deal => deal.dealId > 0)
        .sort((a, b) => b.dealId - a.dealId);
};

/**
 * Запись в ленту карточки запуска: почему обзвон не поставлен. Без неё
 * пропуск выглядел бы как «ничего не произошло» — человек, ставивший обзвон
 * списком, не отличил бы обход от потерянного хука. Разметка — HTML ленты
 * (`timeline.consts`), переносы — обычные `\n`.
 */
export const buildColdSkipBusyNote = (input: {
    domain: string;
    deals: readonly BusyBaseDeal[];
    names: UserNameMap;
}): string => {
    const { domain, deals, names } = input;
    const shown = deals.slice(0, BUSY_DEALS_NOTE_LIMIT).map(deal => {
        const owner = deal.responsibleId
            ? names[deal.responsibleId] || `сотрудник #${deal.responsibleId}`
            : 'без ответственного';
        return `${timelineLink(crmCardUrl(domain, 'deal', deal.dealId), `#${deal.dealId}`)} — ${owner}`;
    });
    const rest = deals.length - shown.length;
    return [
        `${timelineBold('Холодный обзвон не поставлен')}: клиент уже в работе.`,
        `${deals.length > 1 ? 'Открытые основные сделки' : 'Открытая основная сделка'}: ` +
            `${shown.join('; ')}${rest > 0 ? ` и ещё ${rest}` : ''}.`,
        'Сделки и задачи клиента не изменены.',
    ].join('\n');
};
