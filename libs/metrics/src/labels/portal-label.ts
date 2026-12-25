import { BoundedLabel, LABEL_OTHER } from './bounded-label';

/** Портал неизвестен: домена нет или это не имя хоста. */
export const PORTAL_LABEL_UNKNOWN = 'unknown';

/** Сколько разных порталов различает метка; остальные — `other`. */
export const PORTAL_LABEL_MAX = 30;

const HOST_MAX_LENGTH = 253;
const HOST_PATTERN =
    /^[a-z0-9](?:[a-z0-9-]*[a-z0-9])?(?:\.[a-z0-9](?:[a-z0-9-]*[a-z0-9])?)+$/;

/**
 * Домен портала для метки: нижний регистр, без схемы, порта и пути — один
 * портал не распадается на несколько рядов. Не имя хоста — `unknown`.
 */
export function normalizePortalLabel(raw: string | null | undefined): string {
    const [host] = (raw ?? '')
        .trim()
        .toLowerCase()
        .replace(/^https?:\/\//, '')
        .split(/[/?#:]/, 1);
    return host.length <= HOST_MAX_LENGTH && HOST_PATTERN.test(host)
        ? host
        : PORTAL_LABEL_UNKNOWN;
}

/** Метка портала: нормализация домена и потолок разных порталов. */
export class PortalLabel {
    private readonly portals: BoundedLabel;

    constructor(max: number = PORTAL_LABEL_MAX) {
        this.portals = new BoundedLabel(max);
    }

    /** Портал настоящий (сессия, посчитанный отчёт) — занимает место. */
    admit(domain: string | null | undefined): string {
        const portal = normalizePortalLabel(domain);
        return portal === PORTAL_LABEL_UNKNOWN
            ? portal
            : this.portals.admit(portal);
    }

    /**
     * Домен ещё не подтверждён (задача упала — портала может и не быть):
     * место не занимает, незнакомый — `other`.
     */
    peek(domain: string | null | undefined): string {
        const portal = normalizePortalLabel(domain);
        return portal === PORTAL_LABEL_UNKNOWN
            ? portal
            : this.portals.peek(portal);
    }
}

/**
 * Второй потолок для гистограмм «портал × разрез»: рядов там десяток на
 * каждое сочетание, и одного потолка порталов мало. Сочетание не влезло в
 * `combinations` — портал уходит в `other`, остальные метки остаются.
 */
export function capPortalCombination(
    combinations: BoundedLabel,
    portal: string,
    ...rest: readonly string[]
): string {
    if (portal === PORTAL_LABEL_UNKNOWN || portal === LABEL_OTHER) {
        return portal;
    }
    return combinations.admit([portal, ...rest].join('|')) === LABEL_OTHER
        ? LABEL_OTHER
        : portal;
}
