/**
 * Что разрешено очищать из админки («База данных → таблицы»).
 *
 * Список закрытый: имя таблицы из запроса никогда не превращается в SQL —
 * запрос выбирает только ключ из этого перечня. Новую «мёртвую» таблицу
 * добавляют сюда кодом, после решения владельца.
 */
export enum DbCleanupTargetEnum {
    TELESCOPE = 'telescope',
}

export interface DbCleanupTarget {
    /** Название для людей. */
    readonly label: string;
    /** Что это за данные и почему их можно удалить. */
    readonly description: string;
    /**
     * Таблицы в порядке очистки: сначала зависимые (с внешним ключом),
     * потом те, на которые ссылаются.
     */
    readonly tables: readonly string[];
    /** Откуда брать дату самой свежей записи. */
    readonly freshness: { readonly table: string; readonly column: string };
    /**
     * Сколько дней в таблицу не должно быть записей, чтобы очистка была
     * разрешена. Защита на случай, если запись снова включили.
     */
    readonly minIdleDays: number;
}

export const DB_CLEANUP_TARGETS: Readonly<
    Record<DbCleanupTargetEnum, DbCleanupTarget>
> = {
    [DbCleanupTargetEnum.TELESCOPE]: {
        label: 'Laravel Telescope',
        description:
            'Отладочный журнал старого приложения на Laravel: запросы, SQL, ' +
            'задачи очереди и ошибки вместе с содержимым. Никем не читается.',
        tables: [
            'telescope_entries_tags',
            'telescope_entries',
            'telescope_monitoring',
        ],
        freshness: { table: 'telescope_entries', column: 'created_at' },
        minIdleDays: 30,
    },
};

/** Имя таблицы или колонки — только строчные латинские буквы, цифры и `_`. */
const SAFE_IDENTIFIER = /^[a-z0-9_]+$/;

/**
 * Проверка имени перед подстановкой в SQL. Имена берутся только из
 * {@link DB_CLEANUP_TARGETS}, проверка — вторая линия защиты.
 */
export function assertSafeIdentifier(name: string): string {
    if (!SAFE_IDENTIFIER.test(name)) {
        throw new Error(`Недопустимое имя в SQL: «${name}»`);
    }
    return name;
}

export function isDbCleanupTarget(value: string): value is DbCleanupTargetEnum {
    return (Object.values(DbCleanupTargetEnum) as string[]).includes(value);
}
