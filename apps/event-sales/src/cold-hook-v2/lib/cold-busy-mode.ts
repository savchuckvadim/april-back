import { IBXDeal } from '@/modules/bitrix';
import { IBXTask } from '@/modules/bitrix/domain/tasks/task';
import {
    crmCardUrl,
    timelineBold,
    timelineLink,
} from '@lib/bitrix/consts/timeline.consts';
import {
    XO_START_BUSY_DUPLICATE_TASK,
    XoStartBusyDuplicateTask,
} from '@lib/portal-lib/store/app-settings/portal-app-settings.schema';
import { bxFieldText } from '@lib/shared/lib/utils';
import { UserNameMap } from '../../shared/lead-request/user-name.resolver';
import { IResolvedColdCallData } from '../type/cold-hook-silence.interface';
import { ColdStartDecision } from './cold-force.decision';
import { isXoTaskTitle } from './xo-task-title';

/**
 * Режим «клиент в работе» (`busy`, владелец 16.12.2026) — чистые функции,
 * без Bitrix и портала.
 *
 * alfacentr 16.12.2026: холодный обзвон поставили списком на 802 компании,
 * у 427 уже была открытая основная сделка — 224 забрали у коллег, их
 * рабочие задачи закрыли. «Занят» здесь — у клиента есть открытая
 * «ОП Основная», чья угодно: чужая, самого ответственного обзвона, входная.
 *
 *  - `skip` — клиент пропускается ЦЕЛИКОМ: ничего не закрывается, не
 *    создаётся и не переназначается, в карточку запуска — пояснение;
 *  - `assign` — задача и сделка ХО ставятся тому, кто ведёт клиента
 *    (ответственному самой свежей открытой основной), его работа не
 *    трогается; вторую задачу ставит или нет настройка портала.
 *
 * Чем отличается от `force=N` (`decideColdStart`): тот уступает только
 * ЧУЖОЙ основной, при своей идёт дальше, закрывает входную сделку с её
 * связями и шлёт владельцу «у вас попытались забрать». Здесь входная не
 * трогается и никому ничего не пишется, кроме карточки запуска (и, в
 * `assign`, работающего — ему и ставится звонок).
 */

/** Открытая основная сделка, из-за которой клиент считается занятым. */
export interface BusyBaseDeal {
    dealId: number;
    /** 0 — у сделки нет ответственного. */
    responsibleId: number;
}

/** Открытая задача клиента, из-за которой вторую не ставим. */
export interface OpenTaskRef {
    id: number;
    title: string;
    responsibleId: number;
}

/** Сколько сделок/задач называем в пояснении; дальше — «и ещё N». */
const NOTE_LINKS_LIMIT = 5;

const toId = (raw: unknown): number => {
    const id = Number(raw);
    return Number.isFinite(id) && id > 0 ? id : 0;
};

/** Режим смотрит на занятость: `skip` или `assign`. Пусто/`take` — решает force. */
export const isBusyAwareColdCall = (
    data: Pick<IResolvedColdCallData, 'busyMode'>,
): boolean => data.busyMode === 'skip' || data.busyMode === 'assign';

/**
 * Основные сделки, из-за которых клиент занят, свежие первыми.
 * Пусто — обычный путь: режим не задан либо открытых основных нет.
 */
export const findBusyBaseDeals = (
    data: Pick<IResolvedColdCallData, 'busyMode'>,
    openBaseDeals: readonly Pick<IBXDeal, 'ID' | 'ASSIGNED_BY_ID' | 'CLOSED'>[],
): BusyBaseDeal[] => {
    if (!isBusyAwareColdCall(data)) return [];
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
 * Кому ставить обзвон в `assign`: ответственный самой свежей открытой
 * основной, который РАБОТАЕТ (`activeIds`; null — проверить не удалось,
 * считаем работающими всех). Основные без ответственного и основные
 * неработающих — ничья работа (как в `decideColdStart`); нет ни одной с
 * работающим — null, клиент свободен. Свежая основная на уволенном не
 * должна заслонять более старую на работающем коллеге — иначе обычный
 * старт закрыл бы его работу.
 */
export const pickBusyWorker = (
    deals: readonly BusyBaseDeal[],
    activeIds: ReadonlySet<number> | null = null,
): BusyBaseDeal | null =>
    deals.find(
        deal =>
            deal.responsibleId > 0 &&
            (activeIds === null || activeIds.has(deal.responsibleId)),
    ) ?? null;

/** Строка задачи из tasks.task.list: ключи camelCase, у старых ответов — ВЕРХНИЕ. */
export const toOpenTaskRef = (task: IBXTask): OpenTaskRef => {
    const raw = task as unknown as Record<string, unknown>;
    return {
        id: toId(raw['id'] ?? raw['ID']),
        title: bxFieldText(raw['title'] ?? raw['TITLE']) ?? '',
        responsibleId: toId(raw['responsibleId'] ?? raw['RESPONSIBLE_ID']),
    };
};

/**
 * Открытые задачи клиента на работающем, из-за которых вторую не ставим
 * (`xo_start_busy_duplicate_task`): `always` — никогда не мешают; `skip_xo`
 * — мешает открытая «Холодный обзвон …» (обзвон уже запланирован);
 * `skip_any` — любая открытая задача группы ОП.
 */
export const findWorkerOpenTasks = (
    tasks: readonly IBXTask[],
    workerId: number,
    rule: XoStartBusyDuplicateTask,
): OpenTaskRef[] => {
    if (rule === XO_START_BUSY_DUPLICATE_TASK.always || workerId <= 0) {
        return [];
    }
    return tasks
        .map(toOpenTaskRef)
        .filter(task => task.id > 0 && task.responsibleId === workerId)
        .filter(
            task =>
                rule === XO_START_BUSY_DUPLICATE_TASK.skipAny ||
                isXoTaskTitle(task.title),
        );
};

/**
 * Решение `assign`: обзвон — работающему. `foreign` пуст намеренно: записи
 * «забрали» / «попытались забрать» и push коллегам в этом режиме не
 * положены, а именно по `foreign` их строит форматтер.
 */
export const decideColdAssign = (worker: BusyBaseDeal): ColdStartDecision => ({
    mode: 'assign',
    foreign: [],
    takenEntry: null,
    assigned: worker,
    reason:
        `busy=assign: клиент в работе у сотрудника #${worker.responsibleId} ` +
        `(основная сделка #${worker.dealId}) — обзвон ставим ему, работа не тронута`,
});

const personName = (names: UserNameMap, id: number): string =>
    id ? names[id] || `сотрудник #${id}` : 'без ответственного';

const andMore = (total: number, shown: number): string =>
    total > shown ? ` и ещё ${total - shown}` : '';

/**
 * Запись в ленту карточки запуска: почему обзвон не поставлен (`skip`). Без
 * неё пропуск выглядел бы как «ничего не произошло» — человек, ставивший
 * обзвон списком, не отличил бы обход от потерянного хука. Разметка — HTML
 * ленты (`timeline.consts`), переносы — обычные `\n`.
 */
export const buildColdSkipBusyNote = (input: {
    domain: string;
    deals: readonly BusyBaseDeal[];
    names: UserNameMap;
}): string => {
    const { domain, deals, names } = input;
    const shown = deals
        .slice(0, NOTE_LINKS_LIMIT)
        .map(
            deal =>
                `${timelineLink(crmCardUrl(domain, 'deal', deal.dealId), `#${deal.dealId}`)} — ${personName(names, deal.responsibleId)}`,
        );
    return [
        `${timelineBold('Холодный обзвон не поставлен')}: клиент уже в работе.`,
        `${deals.length > 1 ? 'Открытые основные сделки' : 'Открытая основная сделка'}: ` +
            `${shown.join('; ')}${andMore(deals.length, shown.length)}.`,
        'Сделки и задачи клиента не изменены.',
    ].join('\n');
};

/** Ссылка на задачу Битрикса: `user/0` открывает её любому, у кого есть права. */
export const taskCardUrl = (domain: string, taskId: number): string =>
    `https://${domain}/company/personal/user/0/tasks/task/view/${taskId}/`;

/**
 * Запись в ленту карточки запуска: `assign`, но у работающего уже есть
 * открытая задача по клиенту — вторую не ставим (настройка портала).
 */
export const buildColdBusyDuplicateNote = (input: {
    domain: string;
    worker: BusyBaseDeal;
    tasks: readonly OpenTaskRef[];
    names: UserNameMap;
}): string => {
    const { domain, worker, tasks, names } = input;
    const shown = tasks
        .slice(0, NOTE_LINKS_LIMIT)
        .map(task =>
            timelineLink(
                taskCardUrl(domain, task.id),
                `#${task.id}${task.title ? ` «${task.title}»` : ''}`,
            ),
        );
    return [
        `${timelineBold('Холодный обзвон не поставлен')}: у сотрудника ` +
            `${personName(names, worker.responsibleId)} уже есть ` +
            `${tasks.length > 1 ? 'открытые задачи' : 'открытая задача'} по клиенту ` +
            `(${timelineLink(crmCardUrl(domain, 'deal', worker.dealId), `сделка #${worker.dealId}`)}).`,
        `${tasks.length > 1 ? 'Задачи' : 'Задача'}: ${shown.join('; ')}${andMore(tasks.length, shown.length)}.`,
        'Сделки и задачи клиента не изменены.',
    ].join('\n');
};
