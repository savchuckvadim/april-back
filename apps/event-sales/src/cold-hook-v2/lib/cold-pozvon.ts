import { IBXDeal } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { ColdBaseStageTarget } from './cold-flow-options';

/**
 * Режим прозвона: клиента обзванивает робот автодозвона, а не человек
 * (gsr, Бот Манго, 21.12.2026). Вход сделки «ОП Основная» в стадию
 * прозвона запускает робота; дозвонился — робот сам уводит сделку дальше.
 *
 * Здесь только чистые функции: разбор адреса стадии из настройки портала,
 * поля следа и отбор сделок. Запись — в потоке сделок холодного старта.
 */

/** Разделитель воронки и стадии в `STAGE_ID` Битрикса: `C97:UC_YJOC8K`. */
const CATEGORY_PREFIX = /^C(\d+):/;

/** Настройки режима прозвона портала (`xo_start_pozvon_*`). */
export interface ColdPozvonOptions {
    /** Стадия запуска автодозвона; null — режим на портале выключен. */
    stage: ColdBaseStageTarget | null;
    /** Промежуточная стадия перезапуска; null — перезапуск не работает. */
    restartStage: ColdBaseStageTarget | null;
    /** Стадии, сделки которых прозвон не трогает вовсе. */
    skipStages: ReadonlySet<string>;
}

/** Прозвон выключен: ни стадии запуска, ни стадии перезапуска. */
export const COLD_POZVON_DEFAULT_OPTIONS: ColdPozvonOptions = {
    stage: null,
    restartStage: null,
    skipStages: new Set(),
};

/**
 * Адрес стадии из настройки портала (`C97:UC_YJOC8K`) → воронка + стадия.
 *
 * Воронку берём ИЗ САМОГО адреса, а не из слепка: настройка может указывать
 * на воронку, которой у нас нет в каноне, и подставить туда «ОП Основную»
 * значило бы увести сделку не в ту воронку молча. Общая воронка (0) пишется
 * без префикса — для неё `CATEGORY_ID` не трогаем.
 *
 * null — настройка пуста или значение не похоже на адрес стадии.
 */
export const parseBaseStageTarget = (
    raw: string | null | undefined,
): ColdBaseStageTarget | null => {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    const match = CATEGORY_PREFIX.exec(value);
    if (!match) {
        // Стадия общей воронки: «NEW», «PREPAYMENT_INVOICE».
        return /^[A-Za-z0-9_]+$/.test(value)
            ? { categoryId: '0', stageId: value }
            : null;
    }
    const stageSuffix = value.slice(match[0].length);
    if (!/^[A-Za-z0-9_]+$/.test(stageSuffix)) return null;
    return { categoryId: match[1], stageId: value };
};

/**
 * Стадии-исключения из настройки: «C97:UC_EEKDAI, C97:LOSE» → набор.
 * Клиента в такой стадии прозвон не трогает ни при отправке, ни при
 * перезапуске (на gsr это «Не трогать»).
 */
export const parseSkipStages = (
    raw: string | null | undefined,
): ReadonlySet<string> =>
    new Set(
        String(raw ?? '')
            .split(',')
            .map(item => item.trim())
            .filter(item => item.length > 0),
    );

/** UF-ключ поля сделки/компании по коду; null — поле не установлено. */
const fieldKey = (
    portal: PortalModel,
    entity: 'deal' | 'company',
    code: string,
): string | null => {
    const field = portal.getEntityFieldByCode(entity, code);
    return field?.bitrixId ? `UF_CRM_${field.bitrixId}` : null;
};

/** Коды полей следа прозвона (реестр portal-lib). */
export const POZVON_TRACE_FIELD_CODES = {
    lastAt: 'op_pozvon_last_at',
    count: 'op_pozvon_count',
} as const;

/**
 * След прозвона для фильтров Битрикса: когда запускали и сколько раз.
 *
 * Счётчик читается из ТЕКУЩЕЙ строки сущности и увеличивается на единицу:
 * в режиме прозвона не создаётся ни задачи, ни сделки ХО, ни строки KPI,
 * поэтому иначе настойчивость обзвона нигде не видна. Поля не установлены
 * на портале — молча ничего не пишем: работа важнее следа.
 */
export const pozvonTraceFields = (
    portal: PortalModel,
    entity: 'deal' | 'company',
    current: Record<string, unknown> | null,
    now: string,
): Record<string, string | number> => {
    const fields: Record<string, string | number> = {};
    const lastAtKey = fieldKey(portal, entity, POZVON_TRACE_FIELD_CODES.lastAt);
    if (lastAtKey) fields[lastAtKey] = now;
    const countKey = fieldKey(portal, entity, POZVON_TRACE_FIELD_CODES.count);
    if (countKey) {
        fields[countKey] = nextCount(current?.[countKey]);
    }
    return fields;
};

/** Текущее значение счётчика + 1; мусор и пустота считаются нулём. */
const nextCount = (raw: unknown): number => {
    const value = Number(
        typeof raw === 'string' || typeof raw === 'number' ? raw : 0,
    );
    return (Number.isFinite(value) && value > 0 ? Math.trunc(value) : 0) + 1;
};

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
    /** Клиент уже в стадии прозвона — перезапускаем робота. */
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
 * Лишние открытые основные: все, кроме той, которую прозвон оставляет в
 * работе. Остаётся самая свежая (наибольший id) — как и при обычном
 * «с очищением», где остаётся актуальная работа клиента.
 */
export const extraBaseDeals = (
    openBaseDeals: readonly PozvonDeal[],
    keepDealId: number | null,
): PozvonDeal[] =>
    openBaseDeals.filter(deal => deal.dealId !== Number(keepDealId ?? 0));

/**
 * Какую основную прозвон ведёт в стадию прозвона: самую свежую открытую.
 * Открытых нет — null, и тогда поток заводит новую, как обычный обзвон.
 */
export const pickPozvonBaseDeal = (
    openBaseDeals: readonly PozvonDeal[],
): PozvonDeal | null =>
    openBaseDeals.reduce<PozvonDeal | null>(
        (best, deal) =>
            best === null || deal.dealId > best.dealId ? deal : best,
        null,
    );
