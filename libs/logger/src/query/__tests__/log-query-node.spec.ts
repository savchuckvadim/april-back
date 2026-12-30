import { createGlobalValidationPipe } from '@lib/core/bootstrap/global-validation-pipe';
import { LogsQueryDto, LogsRowsQueryDto } from '../admin/dto/logs-admin.dto';
import { LogQueryClient, LogQueryRepository } from '../log-query.repository';
import { normalizeLogFilter } from '../log-query.service';
import {
    buildAppsSql,
    buildDomainsSql,
    buildNodeColumnSql,
    buildNodesSql,
    buildRowsSql,
    buildTopErrorsSql,
    LogSql,
} from '../log-query.sql';

const byNode = { hours: 24, node: 'node3' };

describe('SQL журналов: узел', () => {
    it('колонка есть — поле и условие по колонке, значение параметром', () => {
        const sql = buildRowsSql(byNode, 10, true);
        expect(sql.query).toContain('env, node AS node,');
        expect(sql.query).toContain('AND node = {node:String}');
        expect(sql.query).not.toContain('node3');
        expect(sql.params).toEqual({ hours: 24, limit: 10, node: 'node3' });
    });

    it('колонки нет — поле пустое, условие ложное, к колонке не обращаемся', () => {
        const sql = buildRowsSql(byNode, 10, false);
        expect(sql.query).toContain("env, '' AS node,");
        expect(sql.query).toContain("AND '' = {node:String}");
        expect(sql.query).not.toContain('node AS node');
    });

    it('без фильтра по узлу условия нет — с колонкой и без', () => {
        for (const hasNodeColumn of [true, false]) {
            const sql = buildRowsSql({ hours: 24 }, 10, hasNodeColumn);
            expect(sql.query).not.toContain('{node:String}');
            expect(sql.params).toEqual({ hours: 24, limit: 10 });
        }
    });

    it('сводные запросы фильтруют по узлу тем же выражением', () => {
        const build = (hasNodeColumn: boolean): LogSql[] => [
            buildAppsSql(byNode, hasNodeColumn),
            buildTopErrorsSql(byNode, 5, hasNodeColumn),
            buildDomainsSql(byNode, 5, hasNodeColumn),
        ];
        for (const sql of build(true)) {
            expect(sql.query).toContain('AND node = {node:String}');
            expect(sql.params.node).toBe('node3');
        }
        for (const sql of build(false)) {
            expect(sql.query).toContain("AND '' = {node:String}");
        }
    });

    it('список узлов: непустые, без повторов, по алфавиту', () => {
        const sql = buildNodesSql({ hours: 24 }, true);
        expect(sql.query).toContain('SELECT DISTINCT node AS node');
        expect(sql.query).toContain("AND node != ''");
        expect(sql.query).toContain('ORDER BY node');
        expect(buildNodesSql({ hours: 24 }, false).query).toContain(
            "AND '' != ''",
        );
    });

    it('список узлов не сжимается до выбранного узла', () => {
        for (const hasNodeColumn of [true, false]) {
            const sql = buildNodesSql(byNode, hasNodeColumn);
            expect(sql.query).not.toContain('{node:String}');
            expect(sql.params.node).toBeUndefined();
        }
    });

    it('вопрос о колонке — по текущей базе и таблице журналов', () => {
        const sql = buildNodeColumnSql();
        expect(sql.query).toContain('FROM system.columns');
        expect(sql.query).toContain('database = currentDatabase()');
        expect(sql.params).toEqual({ table: 'app_logs', column: 'node' });
    });
});

/** Клиент ClickHouse: ответ на вопрос о колонке — по очереди, на остальное — строки. */
const setup = (
    columnAnswers: (string | Error)[],
    rows: Record<string, unknown>[] = [],
) => {
    const asked: string[] = [];
    const queries: string[] = [];
    const client: LogQueryClient = {
        rows: <T>(sql: LogSql) => {
            if (!sql.query.includes('system.columns')) {
                queries.push(sql.query);
                return Promise.resolve(rows as T[]);
            }
            const answer = columnAnswers[asked.push(sql.query) - 1];
            return answer instanceof Error
                ? Promise.reject(answer)
                : Promise.resolve([{ count: answer }] as T[]);
        },
        close: () => Promise.resolve(),
    };
    const repository = new LogQueryRepository();
    repository.useClient(client);
    return { repository, asked, queries };
};

describe('LogQueryRepository: колонка узла', () => {
    it('колонка есть — узел в строке ответа, вопрос задан один раз', async () => {
        const { repository, asked, queries } = setup(
            ['1'],
            [{ app: 'bot', node: 'node3' }],
        );
        const [row] = await repository.rows(byNode, 10);
        await repository.rows(byNode, 10);
        expect(row.node).toBe('node3');
        expect(queries[1]).toContain('AND node = {node:String}');
        expect(asked).toHaveLength(1);
    });

    it('колонки нет — прежние строки с пустым узлом, ответ тоже помним', async () => {
        const { repository, asked, queries } = setup(
            ['0'],
            [{ app: 'bot', message: 'x', node: '' }],
        );
        const [row] = await repository.rows({ hours: 1 }, 10);
        await repository.apps({ hours: 1 });
        expect(row).toMatchObject({ app: 'bot', message: 'x', node: '' });
        expect(queries[0]).toContain("'' AS node");
        expect(asked).toHaveLength(1);
    });

    it('вопрос о колонке упал — запрос идёт без неё, следующий спрашивает снова', async () => {
        const { repository, asked, queries } = setup([
            new Error('ClickHouse занят'),
            '1',
        ]);
        await expect(repository.rows(byNode, 10)).resolves.toEqual([]);
        await repository.rows(byNode, 10);
        await repository.rows(byNode, 10);
        expect(queries[0]).toContain("'' = {node:String}");
        expect(queries[1]).toContain('node = {node:String}');
        expect(asked).toHaveLength(2);
    });

    it('параллельные запросы сводки ждут один ответ', async () => {
        const { repository, asked, queries } = setup(['1']);
        await Promise.all([
            repository.apps(byNode),
            repository.topErrors(byNode, 5),
            repository.domains(byNode, 5),
            repository.nodes(byNode),
        ]);
        expect(asked).toHaveLength(1);
        expect(queries).toHaveLength(4);
    });

    it('узлы: только непустые имена', async () => {
        const { repository } = setup(
            ['1'],
            [{ node: 'node1' }, { node: '' }, { node: 'node3' }],
        );
        expect(await repository.nodes({ hours: 1 })).toEqual([
            'node1',
            'node3',
        ]);
    });
});

describe('Фильтр по узлу: разбор запроса', () => {
    const parseAs = (
        metatype: typeof LogsQueryDto,
        query: Record<string, string>,
    ): Promise<LogsQueryDto> =>
        createGlobalValidationPipe().transform(query, {
            type: 'query',
            metatype,
        }) as Promise<LogsQueryDto>;
    const parse = (query: Record<string, string>): Promise<LogsQueryDto> =>
        parseAs(LogsRowsQueryDto, query);

    it('имя узла проходит, пустое — без условия', async () => {
        expect((await parse({ node: 'node3' })).node).toBe('node3');
        const { node } = await parse({ node: '' });
        expect(normalizeLogFilter({ hours: 24, node }).node).toBeUndefined();
        expect(normalizeLogFilter({ hours: 24, node: ' node3 ' }).node).toBe(
            'node3',
        );
    });

    it('сводка принимает узел так же, как список строк', async () => {
        expect((await parseAs(LogsQueryDto, { node: 'node1' })).node).toBe(
            'node1',
        );
        await expect(
            parseAs(LogsQueryDto, { node: 'node 1' }),
        ).rejects.toThrow();
    });

    it('чужие знаки и длинное имя — ошибка запроса', async () => {
        await expect(parse({ node: "node3' OR 1" })).rejects.toThrow();
        await expect(parse({ node: 'a'.repeat(33) })).rejects.toThrow();
    });
});
