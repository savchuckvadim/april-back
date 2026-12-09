/**
 * «Преобразовать в работу» при открытой «ОП Основной» компании — ЧИСТАЯ
 * логика без I/O (решение владельца 09.12.2026).
 *
 * Конвертация (isXo=N) раньше видела только сделки самого лида и при уже
 * идущей работе с компанией создавала ВТОРУЮ основную сделку. Теперь лид,
 * у которого своей открытой основной нет, присоединяется к открытой
 * основной своей компании: сделка не создаётся, стадия и ответственный
 * сделки не меняются, лид уходит в «Присоединённые лиды».
 */
import {
    compareFreshness,
    DealFreshness,
} from '../../../shared/lead-request/deal-freshness.util';

type BxRow = Record<string, unknown>;

/** Что известно о лиде до поиска работы компании. */
export interface ICompanyWorkCandidate {
    isXo: 'Y' | 'N';
    isConverted: boolean;
    companyId: number | null;
    /** Все известные сделки лида: по ссылке, конвертации и from_lead. */
    ownDeals: readonly BxRow[];
}

const text = (raw: unknown): string =>
    typeof raw === 'string' || typeof raw === 'number' ? String(raw) : '';

const isOpen = (row: BxRow): boolean => text(row.CLOSED).toUpperCase() !== 'Y';

const isOpenBase = (row: BxRow, baseCategoryId: string): boolean =>
    text(row.CATEGORY_ID) === baseCategoryId && isOpen(row);

/**
 * Искать ли открытую основную компании: только конвертация, у лида есть
 * компания, лид не закрыт штатной конвертацией и своей открытой основной
 * у него нет. ХО-ветку решает поиск повторной заявки (planRepeat).
 */
export function needsCompanyWork(
    candidate: ICompanyWorkCandidate,
    baseCategoryId: string,
): boolean {
    return (
        candidate.isXo === 'N' &&
        !candidate.isConverted &&
        !!candidate.companyId &&
        !candidate.ownDeals.some(row => isOpenBase(row, baseCategoryId))
    );
}

const freshnessOf = (row: BxRow): DealFreshness => {
    const modified = Date.parse(text(row.DATE_MODIFY));
    return {
        modifiedAtMs: Number.isFinite(modified) ? modified : null,
        id: Number(row.ID) || 0,
    };
};

/**
 * Сделка, к которой присоединяется лид: самая свежая открытая основная
 * компании (то же правило свежести, что у повторной заявки). Нет — null.
 */
export function pickCompanyWorkDeal(
    rows: readonly BxRow[],
    baseCategoryId: string,
): BxRow | null {
    const open = rows.filter(row => isOpenBase(row, baseCategoryId));
    if (!open.length) return null;
    return [...open].sort((a, b) =>
        compareFreshness(freshnessOf(a), freshnessOf(b)),
    )[0];
}

/**
 * Запись в историю сделки — БЕЗ `#`: значение уходит batch-командой, и
 * Битрикс обрезает его на первом `#` (см. repeatJoinHistoryText).
 */
export const companyWorkHistoryText = (leadId: number): string =>
    `Лид ${leadId} присоединён к открытой ОП Основной компании (Преобразовать в работу)`;

/**
 * Ответственный лида при присоединении к работе компании — ответственный
 * сделки (решение владельца 09.12.2026). `active` — работающие сотрудники:
 * уволенному лид не переходит (null). `active = null` — без проверки
 * (сбор id для запроса «кто работает»).
 */
export function companyWorkOwnerId(
    ctx: { joinedToCompanyWork?: boolean; existingOurDeal: unknown },
    active: ReadonlySet<number> | null,
): number | null {
    if (!ctx.joinedToCompanyWork || !ctx.existingOurDeal) return null;
    const ownerId = Number((ctx.existingOurDeal as BxRow).ASSIGNED_BY_ID);
    if (!Number.isFinite(ownerId) || ownerId <= 0) return null;
    return active === null || active.has(ownerId) ? ownerId : null;
}
