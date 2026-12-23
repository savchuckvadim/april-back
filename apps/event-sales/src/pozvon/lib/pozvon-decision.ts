import { IBXDeal } from '@/modules/bitrix';

/**
 * Решения прозвона по одному клиенту — чистые функции без Битрикса:
 * что делать с клиентом и какие его сделки трогать.
 */

/**
 * Сделка в разрезе, нужном отбору прозвона. Своя форма, а не `IBXDeal`:
 * строки Битрикса приходят и числами, и строками, а решения тут
 * принимаются по стадии и идентификатору — приводим на входе один раз
 * ({@link toPozvonDeal}), как это делает режим «клиент в работе».
 */
export interface PozvonDeal {
    dealId: number;
    /** `STAGE_ID` как есть: сравнивается с адресами из настроек. */
    stageId: string;
    /** 0 — у сделки нет ответственного. */
    responsibleId: number;
}

/** Строка сделки Битрикса → форма отбора прозвона. */
export const toPozvonDeal = (
    deal: Pick<IBXDeal, 'ID' | 'STAGE_ID' | 'ASSIGNED_BY_ID'>,
): PozvonDeal => ({
    dealId: Number(deal.ID),
    stageId: String(deal.STAGE_ID ?? ''),
    responsibleId: Number(deal.ASSIGNED_BY_ID ?? 0) || 0,
});

/** Что прозвон решил делать с клиентом. */
export type PozvonAction =
    /** Клиента в прозвон ещё не отправляли — отправляем. */
    | 'send'
    /** Клиент уже в стадии прозвона или «Дозвона» — перезапускаем робота. */
    | 'restart'
    /** Стадия клиента в исключениях — не трогаем. */
    | 'skip';

/**
 * Что делать с клиентом: отправлять, перезапускать или не трогать.
 *
 * Состояние берётся из ВОРОНКИ, а не из запроса: владелец запускает
 * прозвон сотнями и помнить, кого уже отправляли, не должен. Исключения
 * сильнее всего: клиент в «Не трогать» не отправляется и не перезапускается.
 */
export const decidePozvonAction = (input: {
    openBaseDeals: readonly PozvonDeal[];
    pozvonStageId: string;
    skipStages: ReadonlySet<string>;
    /**
     * Промежуточная стадия перезапуска («Дозвон»): там робот УЖЕ дозвонился.
     * Такой клиент тоже перезапускается, а не отправляется заново — иначе
     * отправка сочла бы его новым, тронула дубли и переназначила
     * ответственного, хотя сделку ведёт живой менеджер (решение 22.12.2026).
     */
    restartStageId?: string;
}): PozvonAction => {
    const { openBaseDeals, pozvonStageId, skipStages, restartStageId } = input;
    const stages = openBaseDeals.map(deal => deal.stageId);
    if (stages.some(stage => skipStages.has(stage))) return 'skip';
    if (stages.includes(pozvonStageId)) return 'restart';
    return restartStageId && stages.includes(restartStageId)
        ? 'restart'
        : 'send';
};

/**
 * Какую основную прозвон ведёт в стадию прозвона при ОТПРАВКЕ: самую
 * свежую открытую. Открытых нет — null, и тогда заводится новая, как при
 * обычном обзвоне.
 */
export const pickPozvonBaseDeal = (
    openBaseDeals: readonly PozvonDeal[],
): PozvonDeal | null =>
    openBaseDeals.reduce<PozvonDeal | null>(
        (best, deal) =>
            best === null || deal.dealId > best.dealId ? deal : best,
        null,
    );

/**
 * Какую сделку ПЕРЕЗАПУСКАТЬ: ту, что стоит в стадии прозвона (свежую из
 * таких), а нет её — в промежуточной стадии («Дозвон»).
 *
 * Не «самую свежую открытую», как при отправке: у клиента может быть
 * вторая основная, например в «Переговорах». До 23.12.2026 перезапуск брал
 * именно её — проводил по кругу сделку из «Переговоров» и тоже оставлял её
 * в «Прозвоне», а сделку, по которой звонил робот, не трогал.
 */
export const pickRestartDeal = (
    openBaseDeals: readonly PozvonDeal[],
    pozvonStageId: string,
    restartStageId?: string,
): PozvonDeal | null => {
    const inStage = (stageId: string): PozvonDeal[] =>
        openBaseDeals.filter(deal => deal.stageId === stageId);
    return (
        pickPozvonBaseDeal(inStage(pozvonStageId)) ??
        (restartStageId ? pickPozvonBaseDeal(inStage(restartStageId)) : null)
    );
};

/**
 * Лишние открытые основные: все, кроме той, которую прозвон оставляет в
 * работе. Закрываются в «Дубль» и при отправке, и при перезапуске: по
 * клиенту должна остаться одна основная (решение владельца 23.12.2026).
 */
export const extraBaseDeals = (
    openBaseDeals: readonly PozvonDeal[],
    keepDealId: number | null,
): PozvonDeal[] =>
    openBaseDeals.filter(deal => deal.dealId !== Number(keepDealId ?? 0));
