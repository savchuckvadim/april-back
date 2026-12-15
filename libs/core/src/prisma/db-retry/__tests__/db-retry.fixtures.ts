import { DbOutageGate } from '../db-outage-gate';
import { DbOutageWindow } from '../db-outage-window';
import { DbRetryDeps } from '../run-with-db-retry';

/** Ошибки связи в том виде, в каком их отдаёт Prisma (сняты в лаборатории infra/ha/lab). */
export const dbErrors = {
    /**
     * «База недоступна». Основная ошибка паузы, когда Router закрыл порт записи; тот же
     * код Prisma ставит при сбросе уже открытого соединения — исход неизвестен.
     */
    cantReach: (): Error =>
        Object.assign(
            new Error(
                "Can't reach database server at `172.30.0.20:6446` Please make sure your database server is running at `172.30.0.20:6446`.",
            ),
            { code: 'P1001' },
        ),
    /** Router принял подключение и ответил, что главного узла нет (редкий случай) */
    routerRefused: (): Error =>
        new Error(
            "Invalid `prisma.$queryRawUnsafe()` invocation: Error in connector: Error querying the database: Server error: `ERROR HY000 (2003): Can't connect to remote MySQL server for client connected to '0.0.0.0:6446'`",
        ),
    /** Узел принимает только чтение: так отвечает бывший главный после смены главного */
    readOnly: (): Error =>
        new Error(
            'kind: QueryError(Server(MysqlError { code: 1290, message: "The MySQL server is running with the --read-only option so it cannot execute this statement", state: "HY000" })), transient: false })',
        ),
    /** Соединение оборвалось */
    closed: (): Error =>
        Object.assign(new Error('Server has closed the connection.'), {
            code: 'P1017',
        }),
    /** Все соединения заняты дольше pool_timeout — это не обрыв связи */
    poolTimeout: (): Error =>
        Object.assign(
            new Error(
                'Timed out fetching a new connection from the connection pool. More info: http://pris.ly/d/connection-pool (Current connection pool timeout: 10, connection limit: 10)',
            ),
            { code: 'P2024' },
        ),
    /** Обычная ошибка данных — не связь */
    duplicate: (): Error =>
        Object.assign(new Error('Unique constraint failed on the fields'), {
            code: 'P2002',
        }),
};

export interface RetryHarness {
    deps: DbRetryDeps;
    /** Все паузы по порядку, мс: и цикла повтора, и ожидания у входа */
    sleeps: number[];
    events: {
        outageStarted: jest.Mock;
        recovered: jest.Mock;
        exhausted: jest.Mock;
    };
    /** Проверка «база принимает запись?»; по умолчанию сразу отвечает «да» */
    probe: jest.Mock<Promise<boolean>, []>;
    now: () => number;
    advance: (ms: number) => void;
}

/** Зависимости цикла повтора с ручными часами: sleep двигает время, разброса нет. */
export function makeRetryHarness(maxWaitMs = 20_000): RetryHarness {
    let now = 1_000_000;
    const sleeps: number[] = [];
    const events = {
        outageStarted: jest.fn(),
        recovered: jest.fn(),
        exhausted: jest.fn(),
    };
    const probe = jest.fn<Promise<boolean>, []>().mockResolvedValue(true);
    const clock = {
        window: new DbOutageWindow(maxWaitMs),
        now: (): number => now,
        sleep: (ms: number): Promise<void> => {
            sleeps.push(ms);
            now += ms;
            return Promise.resolve();
        },
        random: (): number => 0.5,
        events,
    };
    const deps: DbRetryDeps = {
        ...clock,
        maxWaitMs,
        gate: new DbOutageGate({ ...clock, probe }),
    };
    return {
        deps,
        sleeps,
        events,
        probe,
        now: () => now,
        advance: ms => {
            now += ms;
        },
    };
}

/** Обращение к базе: сначала падает перечисленными ошибками, потом отдаёт result. */
export function failingThenOk<T>(
    failures: ReadonlyArray<() => Error>,
    result: T,
): jest.Mock<Promise<T>, []> {
    const run = jest.fn<Promise<T>, []>();
    for (const failure of failures) run.mockRejectedValueOnce(failure());
    run.mockResolvedValue(result);
    return run;
}

export const sum = (values: readonly number[]): number =>
    values.reduce((total, value) => total + value, 0);
