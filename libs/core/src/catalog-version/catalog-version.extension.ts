import { Prisma } from 'generated/prisma';
import { bumpCatalogVersion } from './catalog-version';

/**
 * Модели, из которых собирается каталог конструктора (`konstructor/init/data`):
 * комплекты и их состав, группы и блоки, пакеты, прайс, регионы и рабс
 * портала, виды поставки, договоры и меры портала, пункты полей Битрикса
 * (bitrixId «Тип договора»). Запись в любую из них поднимает версию каталога.
 *
 * Новая таблица в выдаче каталога — добавить сюда, иначе её правка дойдёт до
 * конструктора только по сроку кэша. Вложенных записей в эти таблицы через
 * чужие модели в коде нет (сверено 23.12.2026): Prisma передаёт расширению
 * только модель верхнего уровня.
 *
 * Коэффициент НДС рабса (vendor_settings) здесь намеренно не отслеживается:
 * он входит в строку версии ответа конструктора (init-catalog-version.ts).
 */
export const CATALOG_VERSION_MODELS: ReadonlySet<string> = new Set<string>([
    Prisma.ModelName.complects,
    Prisma.ModelName.complect_infoblock,
    Prisma.ModelName.info_groups,
    Prisma.ModelName.Infoblock,
    Prisma.ModelName.infoblock_package,
    Prisma.ModelName.garant_packages,
    Prisma.ModelName.garant_prof_prices,
    Prisma.ModelName.regions,
    Prisma.ModelName.portal_region,
    Prisma.ModelName.supplies,
    Prisma.ModelName.contracts,
    Prisma.ModelName.portal_contracts,
    Prisma.ModelName.portal_measure,
    Prisma.ModelName.measures,
    Prisma.ModelName.bitrixfield_items,
]);

/** Операции Prisma, которые меняют строки. */
export const CATALOG_WRITE_OPERATIONS: ReadonlySet<string> = new Set<string>([
    'create',
    'createMany',
    'createManyAndReturn',
    'update',
    'updateMany',
    'updateManyAndReturn',
    'upsert',
    'delete',
    'deleteMany',
]);

export const isCatalogWrite = (
    model: string | undefined,
    operation: string,
): boolean =>
    model !== undefined &&
    CATALOG_VERSION_MODELS.has(model) &&
    CATALOG_WRITE_OPERATIONS.has(operation);

/** Один запрос Prisma, как его видит query-расширение. */
export interface CatalogVersionQueryCall<A, R> {
    model?: string;
    operation: string;
    args: A;
    query: (args: A) => Promise<R>;
}

/**
 * Запрос как есть; запись в таблицу каталога после успеха поднимает версию.
 * Подъём не ждётся и не бросает (bumpCatalogVersion), ошибка самой записи
 * уходит вызывающему без подъёма.
 */
export function catalogVersionQuery<A, R>(
    call: CatalogVersionQueryCall<A, R>,
): Promise<R> {
    const { model, operation, args, query } = call;
    if (!isCatalogWrite(model, operation)) return query(args);
    return query(args).then(result => {
        bumpCatalogVersion();
        return result;
    });
}

/**
 * Расширение Prisma: запись в таблицы каталога поднимает версию каталога
 * (catalog-version.ts). Подключено в PrismaService — общей точке всех
 * приложений, поэтому правка из админки, загрузка книги цен и установка
 * полей видны конструктору без отдельных вызовов. Сырой SQL расширение не
 * видит: там подъём вызывается явно (InfoblockPrismaRepository.create).
 */
export const catalogVersionExtension = Prisma.defineExtension({
    name: 'catalog-version',
    query: {
        $allOperations(call) {
            return catalogVersionQuery(call);
        },
    },
});
