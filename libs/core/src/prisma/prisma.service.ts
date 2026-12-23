import {
    Injectable,
    OnModuleInit,
    OnModuleDestroy,
    Global,
} from '@nestjs/common';
import { PrismaClient } from 'generated/prisma';
import { dbRetryExtension, isDbRetryEnabled } from './db-retry';
import { laravelTimestampsExtension } from './laravel-timestamps.extension';

/**
 * Клиент, к которому подключается расширение, — без типов моделей: тип
 * расширенного клиента наружу не отдаётся (обращения идут через Proxy), а
 * вывод его типа (ещё и объединением двух веток) на большой схеме упирается
 * в предел TypeScript «Type instantiation is excessively deep» (TS2589).
 */
interface ExtendableClient {
    $extends(extension: unknown): unknown;
}

/** Привязывает функции к нужному `this`, оставляя остальные значения как есть. */
function bindIfFunction(value: unknown, thisArg: object): unknown {
    if (typeof value !== 'function') return value;
    const fn = value as (...args: unknown[]) => unknown;
    return (...args: unknown[]): unknown => fn.apply(thisArg, args);
}

/**
 * Prisma-клиент проекта.
 *
 * Поверх базового клиента подключено расширение {@link laravelTimestampsExtension},
 * которое автоматически проставляет `created_at`/`updated_at` (как это делает
 * Laravel/Eloquent), потому что в общей с Laravel БД у этих колонок нет
 * DB-дефолта.
 *
 * За флагом DB_RETRY подключается второе расширение — {@link dbRetryExtension}:
 * запросы пережидают обрыв связи с базой (смену главного узла) вместо ошибки.
 *
 * Технически `$extends` возвращает новый (иммутабельный) клиент, поэтому
 * конструктор возвращает Proxy: обращения к моделям и query-методам идут в
 * расширенный клиент, а хуки жизненного цикла NestJS остаются на самом сервисе.
 */
@Global()
@Injectable()
export class PrismaService
    extends PrismaClient
    implements OnModuleInit, OnModuleDestroy
{
    constructor() {
        super();

        const withTimestamps = (this as unknown as ExtendableClient).$extends(
            laravelTimestampsExtension,
        ) as ExtendableClient;
        // Повтор при обрыве связи с базой — за флагом DB_RETRY (db-retry/)
        const extended = (
            isDbRetryEnabled()
                ? withTimestamps.$extends(dbRetryExtension)
                : withTimestamps
        ) as Record<string | symbol, unknown>;

        return new Proxy(this, {
            get: (target, property) => {
                if (
                    property === 'onModuleInit' ||
                    property === 'onModuleDestroy'
                ) {
                    return Reflect.get(target, property, target);
                }

                const fromExtended = extended[property];
                if (fromExtended !== undefined) {
                    return bindIfFunction(fromExtended, extended);
                }

                const fromTarget: unknown = Reflect.get(
                    target,
                    property,
                    target,
                );
                return bindIfFunction(fromTarget, target);
            },
        });
    }

    async onModuleInit(): Promise<void> {
        await this.$connect();
    }

    async onModuleDestroy(): Promise<void> {
        await this.$disconnect();
    }
}
