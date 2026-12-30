import {
    Injectable,
    OnModuleDestroy,
    ServiceUnavailableException,
} from '@nestjs/common';
import { createClient } from '@clickhouse/client';
import { buildClickHouseConfig } from '../config/logger.config';
import {
    buildAppsSql,
    buildDomainsSql,
    buildNodeColumnSql,
    buildNodesSql,
    buildRowsSql,
    buildTopErrorsSql,
    LogSql,
} from './log-query.sql';
import {
    LogAppStat,
    LogDomainStat,
    LogErrorPattern,
    LogQueryFilter,
    LogRowView,
} from './log-query.types';
import { LogRawRow as RawRow, num, str } from './log-query.values';

/** Минимальный контракт чтения: в тестах — фейк, в бою — @clickhouse/client. */
export interface LogQueryClient {
    rows<T>(sql: LogSql): Promise<T[]>;
    close(): Promise<void>;
}

function createLogQueryClient(): LogQueryClient | null {
    const config = buildClickHouseConfig();
    if (!config.url) return null;
    const client = createClient({
        url: config.url,
        database: config.database,
        username: config.username,
        password: config.password,
    });
    return {
        rows: async <T>(sql: LogSql) =>
            (
                await client.query({
                    query: sql.query,
                    query_params: sql.params,
                    format: 'JSONEachRow',
                })
            ).json<T>(),
        close: () => client.close(),
    };
}

/**
 * Чтение журналов всех приложений из ClickHouse (таблица, куда пишет
 * `ClickHouseTransport`). Только SELECT, значения — параметрами.
 * Подключение — те же CLICKHOUSE_* env, что у записи; нет CLICKHOUSE_URL —
 * 503 с понятной причиной.
 */
@Injectable()
export class LogQueryRepository implements OnModuleDestroy {
    private client: LogQueryClient | null | undefined;
    /** Есть ли у таблицы колонка узла: спрашиваем один раз за жизнь процесса. */
    private nodeColumn: Promise<boolean> | undefined;

    /** Для тестов: подменить клиент. */
    useClient(client: LogQueryClient | null): void {
        this.client = client;
        this.nodeColumn = undefined;
    }

    async rows(filter: LogQueryFilter, limit: number): Promise<LogRowView[]> {
        const rows = await this.query<RawRow>(
            buildRowsSql(filter, limit, await this.hasNodeColumn()),
        );
        return rows.map(row => ({
            at: str(row.at),
            app: str(row.app),
            env: str(row.env),
            node: str(row.node),
            level: str(row.level),
            context: str(row.context),
            message: str(row.message),
            meta: str(row.meta),
            trace: str(row.trace),
            domain: str(row.domain),
        }));
    }

    async apps(filter: LogQueryFilter): Promise<LogAppStat[]> {
        const rows = await this.query<RawRow>(
            buildAppsSql(filter, await this.hasNodeColumn()),
        );
        return rows.map(row => ({
            app: str(row.app),
            errors: num(row.errors),
            warnings: num(row.warnings),
            total: num(row.total),
            prevErrors: num(row.prevErrors),
            prevTotal: num(row.prevTotal),
            lastAt: str(row.lastAt) || null,
        }));
    }

    async topErrors(
        filter: LogQueryFilter,
        top: number,
    ): Promise<LogErrorPattern[]> {
        const rows = await this.query<RawRow>(
            buildTopErrorsSql(filter, top, await this.hasNodeColumn()),
        );
        return rows.map(row => ({
            app: str(row.app),
            sample: str(row.sample),
            count: num(row.count),
            firstAt: str(row.firstAt),
            lastAt: str(row.lastAt),
            domains: (Array.isArray(row.domains) ? row.domains : [])
                .map(str)
                .filter(Boolean),
        }));
    }

    async domains(
        filter: LogQueryFilter,
        top: number,
    ): Promise<LogDomainStat[]> {
        const rows = await this.query<RawRow>(
            buildDomainsSql(filter, top, await this.hasNodeColumn()),
        );
        return rows.map(row => ({
            domain: str(row.domain),
            errors: num(row.errors),
            warnings: num(row.warnings),
            total: num(row.total),
        }));
    }

    /** Узлы, встреченные за окно, по алфавиту; без колонки узла — пусто. */
    async nodes(filter: LogQueryFilter): Promise<string[]> {
        const rows = await this.query<RawRow>(
            buildNodesSql(filter, await this.hasNodeColumn()),
        );
        return rows.map(row => str(row.node)).filter(Boolean);
    }

    /**
     * Произвольный SELECT по готовому LogSql — для тематических срезов
     * журнала (сбои Битрикса) через то же подключение.
     */
    async select(sql: LogSql): Promise<RawRow[]> {
        return this.query<RawRow>(sql);
    }

    async onModuleDestroy(): Promise<void> {
        await this.client?.close().catch(() => undefined);
    }

    /**
     * Есть ли у таблицы колонка узла: у общего ClickHouse есть, у старого
     * прода нет. Ответ помним; упавший вопрос — нет: этот запрос идёт как «колонки
     * нет», следующий спросит снова. Параллельные запросы ждут один ответ.
     */
    private hasNodeColumn(): Promise<boolean> {
        this.nodeColumn ??= this.query<RawRow>(buildNodeColumnSql())
            .then(rows => num(rows[0]?.count) > 0)
            .catch(() => {
                this.nodeColumn = undefined;
                return false;
            });
        return this.nodeColumn;
    }

    private async query<T>(sql: LogSql): Promise<T[]> {
        if (this.client === undefined) this.client = createLogQueryClient();
        if (!this.client) {
            throw new ServiceUnavailableException(
                'Журналы недоступны: не задан CLICKHOUSE_URL у этого приложения',
            );
        }
        return this.client.rows<T>(sql);
    }
}
