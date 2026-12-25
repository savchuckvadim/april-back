import type { PozvonPlan, PozvonPlanItem } from './pozvon-plan';

/**
 * Хвосты клиента — открытая смежная работа, которую прозвон закрывает
 * перед запуском робота, как холодный обзвон с `force` (решение владельца
 * 24.12.2026): сделки ТМЦ, презентаций и ХО, открытые задачи группы
 * обзвона, элементы смартов «Презентации» и «Звонки по решению».
 *
 * До этого прозвон вёл только «ОП Основную», и у клиента, которого уже
 * обзванивает робот, оставались живые задачи и сделки менеджеров (gsr,
 * компания 95857).
 *
 * Лишние «ОП Основные» сюда НЕ входят: их закрывает `PozvonDuplicateWriter`
 * в «Дубль». Здесь — данные и чистые функции; чтение — `PozvonTailsLoader`,
 * запись — `PozvonTailsCloser`.
 */

/** Смарты, чьи открытые элементы закрываются вместе с работой клиента. */
export const POZVON_TAIL_SMARTS = ['pres', 'zpr'] as const;
export type PozvonTailSmart = (typeof POZVON_TAIL_SMARTS)[number];

/** Сделка-спутник: ТМЦ, презентация или ХО. */
export interface PozvonTailDeal {
    dealId: number;
    /** Воронка — по ней выбирается стадия закрытия. */
    categoryId: string;
    /** 0 — без ответственного. */
    responsibleId: number;
}

export interface PozvonTailTask {
    taskId: number;
    responsibleId: number;
}

export interface PozvonTailElement {
    smart: PozvonTailSmart;
    itemId: number;
    responsibleId: number;
}

/** Открытая смежная работа одного клиента. */
export interface PozvonTails {
    deals: PozvonTailDeal[];
    tasks: PozvonTailTask[];
    elements: PozvonTailElement[];
}

/** Клиент, чьи хвосты ищем: компания и все его открытые основные. */
export interface PozvonTailClient {
    key: string;
    /** 0 — клиент без компании: спутники ищутся по ссылке на его сделку. */
    companyId: number;
    baseDealIds: number[];
}

const SMART_TITLE: Readonly<Record<PozvonTailSmart, string>> = {
    pres: 'карточка «Презентации»',
    zpr: 'карточка «Звонки по решению»',
};

/** «карточка «Презентации» #5» — для журнала и тревоги о незакрытом. */
export const tailElementTitle = ({
    smart,
    itemId,
}: Pick<PozvonTailElement, 'smart' | 'itemId'>): string =>
    `${SMART_TITLE[smart]} #${itemId}`;

export const emptyTails = (): PozvonTails => ({
    deals: [],
    tasks: [],
    elements: [],
});

export const hasTails = (tails: PozvonTails | undefined): boolean =>
    !!tails &&
    tails.deals.length + tails.tasks.length + tails.elements.length > 0;

/**
 * Клиенты разбора, которых прозвон действительно тронет: пропущенных не
 * читаем, а перезапуск без промежуточной стадии (`canRestart: false`) не
 * выполняется — и закрывать хвосты такого клиента не за что.
 */
export const tailClientsOf = (
    items: readonly PozvonPlanItem[],
    canRestart = true,
): PozvonTailClient[] =>
    items
        .filter(
            item =>
                item.action === 'send' ||
                (item.action === 'restart' && canRestart),
        )
        .map(item => ({
            key: item.key,
            companyId: item.companyId,
            baseDealIds: [item.baseDeal, ...item.extraDeals].flatMap(deal =>
                deal ? [deal.dealId] : [],
            ),
        }));

/**
 * «сделок — 2, задач — 1, презентаций — 1, звонков по решению — 1». Нулей
 * не пишет; хвостов нет — пустая строка.
 */
export const tailsSummary = (tails: PozvonTails): string => {
    const elements = (smart: PozvonTailSmart): number =>
        tails.elements.filter(item => item.smart === smart).length;
    return [
        ['сделок', tails.deals.length],
        ['задач', tails.tasks.length],
        ['презентаций', elements('pres')],
        ['звонков по решению', elements('zpr')],
    ]
        .filter(([, count]) => Number(count) > 0)
        .map(([title, count]) => `${title} — ${count}`)
        .join(', ');
};

/**
 * Разбор с пояснением, какие хвосты закроются: по нему владелец до запуска
 * (`mode=preview`) и по журналу видит, что тронет прозвон.
 */
export const withTailNotes = (
    plan: PozvonPlan,
    tails: ReadonlyMap<string, PozvonTails>,
): PozvonPlan => ({
    ...plan,
    items: plan.items.map(item => {
        const found = tails.get(item.key);
        const summary = found ? tailsSummary(found) : '';
        return summary
            ? { ...item, note: `${item.note}; закроем хвосты: ${summary}` }
            : item;
    }),
});
