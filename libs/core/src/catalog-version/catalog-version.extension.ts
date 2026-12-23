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
 * он входит в источник версии кэша конструктора (init-catalog-version.ts).
 * Правки мимо Prisma (ручной SQL, установка полей из Laravel) версию не
 * поднимают — их ловит отпечаток содержимого при плановой пересборке.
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

/**
 * Запись модели завершилась: модель каталога после успеха поднимает версию.
 * Подъём не ждётся и не бросает (bumpCatalogVersion); ошибка самой записи
 * уходит вызывающему без подъёма. Чужая модель — запрос как есть.
 */
export function afterCatalogWrite<R>(
    model: string,
    pending: Promise<R>,
): Promise<R> {
    if (!CATALOG_VERSION_MODELS.has(model)) return pending;
    return pending.then(result => {
        bumpCatalogVersion();
        return result;
    });
}

/**
 * Расширение Prisma: запись в таблицы каталога поднимает версию каталога
 * (catalog-version.ts). Подключено в PrismaService — общей точке всех
 * приложений, поэтому правка из админки, загрузка книги цен и установка
 * полей видны конструктору без отдельных вызовов.
 *
 * Обработчики висят только на операциях записи моделей: чтения и сырые
 * запросы всех приложений идут мимо расширения. createManyAndReturn и
 * updateManyAndReturn в клиенте для MySQL нет. Сырой SQL расширение не
 * видит: там подъём вызывается явно (InfoblockPrismaRepository.create).
 */
export const catalogVersionExtension = Prisma.defineExtension({
    name: 'catalog-version',
    query: {
        $allModels: {
            create({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
            createMany({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
            update({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
            updateMany({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
            upsert({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
            delete({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
            deleteMany({ model, args, query }) {
                return afterCatalogWrite(model, query(args));
            },
        },
    },
});
