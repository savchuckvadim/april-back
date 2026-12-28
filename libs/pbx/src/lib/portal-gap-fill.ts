import type { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { isBitrixWebhookKey } from '@lib/portal-lib/store/keys/portal-webhook-key.util';

/** Портал после дозаполнения и что именно взято из локальной сборки. */
export interface PortalGapFill {
    portal: IPortal;
    /** Секции, взятые из локальной сборки (для лога). */
    filled: string[];
}

/**
 * Достраивает внешний слепок портала данными ЛОКАЛЬНОЙ сборки из нашей БД.
 *
 * Зачем: внешний Laravel-`getportal` отдаёт не все секции — на реальных
 * порталах у него бывает пустой `lead` (а поля лида pbx-install пишет
 * именно в нашу БД). Потребитель в этом случае считает поля
 * «неустановленными» и МОЛЧА пропускает записи: ни ошибки, ни данных.
 *
 * Правило простое и безопасное: секция берётся из локальной сборки,
 * только если внешняя ПУСТА. Внешние данные не перетираются — пока Laravel
 * остаётся источником истины, он же и приоритетный. Исключений два: вебхук
 * (`key`: `nestKey`, если он задан, главнее Laravel-ключа) и группы задач
 * (`callingGroups`).
 */
export const fillPortalGapsFromInternal = (
    external: IPortal,
    internal?: IPortal,
): PortalGapFill => {
    if (!internal) return { portal: external, filled: [] };

    const filled: string[] = [];
    const portal: IPortal = { ...external };

    portal.lead = mergeEntitySection(
        external.lead,
        internal.lead,
        'lead',
        filled,
    );
    portal.company = mergeEntitySection(
        external.company,
        internal.company,
        'company',
        filled,
    );
    portal.contact = mergeEntitySection(
        external.contact,
        internal.contact,
        'contact',
        filled,
    );
    if (!external.deals?.length && internal.deals?.length) {
        portal.deals = internal.deals;
        filled.push('deals');
    }
    // Исключение из правила «внешнее не перетираем» — вебхук: его источник
    // `nestKey` (решение владельца 14.12.2026, уходим от Laravel). Берётся,
    // только если похож на вебхук, иначе остаётся Laravel-ключ. В лог
    // попадает только настоящий пробел: замена ключа идёт на каждый init.
    if (isBitrixWebhookKey(internal.key)) {
        if (!external.key) filled.push('key');
        portal.key = internal.key.trim();
    }
    // Группы задач обе стороны читают из одной таблицы, но слепок живёт 10
    // часов, а локальная сборка минуту: группа, назначенная в админке, нужна
    // приложениям сразу.
    if (internal.callingGroups?.length) {
        portal.callingGroups = internal.callingGroups;
    }

    return { portal, filled };
};

/**
 * Достройка ОДНОЙ секции сущности: поля и категории берутся из локальной
 * сборки независимо друг от друга — у внешнего портала встречается и
 * полностью отсутствующая секция, и секция с полями, но без стадий
 * (тогда «стадия не установлена» ломает SLA и движение статусов).
 */
const mergeEntitySection = <
    T extends { bitrixfields?: unknown[]; categories?: unknown[] },
>(
    external: T | undefined,
    internal: T | undefined,
    label: string,
    filled: string[],
): T | undefined => {
    if (!internal) return external;
    if (!external) {
        if (internal.bitrixfields?.length || internal.categories?.length) {
            filled.push(label);
            return internal;
        }
        return external;
    }

    const section = { ...external };
    if (!external.bitrixfields?.length && internal.bitrixfields?.length) {
        section.bitrixfields = internal.bitrixfields;
        filled.push(`${label}.fields`);
    }
    if (!external.categories?.length && internal.categories?.length) {
        section.categories = internal.categories;
        filled.push(`${label}.stages`);
    }
    return section;
};
