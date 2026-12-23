/**
 * Цели прозвона из сущности: кого запустили и откуда пришёл запуск.
 */

/** Кого прозвон обрабатывает: компанию или сделку из запроса. */
export interface PozvonTarget {
    companyId?: number;
    dealId?: number;
}

/** Откуда запуск: вебхук БП или досылка подстраховки. */
export const POZVON_LAUNCH_SOURCES = ['hook', 'rescue'] as const;
export type PozvonLaunchSource = (typeof POZVON_LAUNCH_SOURCES)[number];

/** Один принятый запуск — так он лежит в окне тишины и в очереди. */
export interface PozvonLaunch {
    target: PozvonTarget;
    /** Номер запуска — сквозной по журналу: приём → окно → разбор → запись. */
    launchId: string;
    source: PozvonLaunchSource;
    /** Когда принят, мс. */
    acceptedAt: number;
}

/** Цель задана: компания или сделка с положительным id. */
export const isPozvonTarget = (target: PozvonTarget): boolean =>
    Number(target.companyId ?? 0) > 0 || Number(target.dealId ?? 0) > 0;

/**
 * Ключ цели: `company:<id>` или `deal:<id>`. По нему схлопываются повторы
 * в окне, ведётся список «принято» для подстраховки и пишется журнал.
 * Компания важнее сделки: запрос несёт что-то одно, а если оба — клиент
 * определяется компанией.
 */
export const pozvonTargetKey = (target: PozvonTarget): string =>
    Number(target.companyId ?? 0) > 0
        ? `company:${Number(target.companyId)}`
        : `deal:${Number(target.dealId ?? 0)}`;

/**
 * Запуски окна без повторов: один и тот же клиент, запущенный дважды за
 * окно, обрабатывается один раз. Остаётся ПОСЛЕДНИЙ запуск — как у окна
 * холодного обзвона; номера схлопнутых уходят в журнал.
 */
export const collapseLaunches = (
    launches: readonly PozvonLaunch[],
): { unique: PozvonLaunch[]; collapsed: PozvonLaunch[] } => {
    const byKey = new Map<string, PozvonLaunch>();
    const collapsed: PozvonLaunch[] = [];
    for (const launch of launches) {
        const key = pozvonTargetKey(launch.target);
        const previous = byKey.get(key);
        if (previous) collapsed.push(previous);
        byKey.set(key, launch);
    }
    return { unique: [...byKey.values()], collapsed };
};
