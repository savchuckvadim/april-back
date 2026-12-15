import { isDbRetryBypassed, withoutDbRetry } from '../db-retry-bypass';
import {
    DB_RETRY_DEFAULT_MAX_WAIT_MS,
    DB_RETRY_ENV,
    isDbRetryEnabled,
    resolveDbRetryMaxWaitMs,
} from '../db-retry.config';

describe('withoutDbRetry — обращения к базе без повторов', () => {
    it('вне вызова обхода нет', () => {
        expect(isDbRetryBypassed()).toBe(false);
    });

    it('внутри обход действует, снаружи после него — нет', async () => {
        await expect(
            withoutDbRetry(() => Promise.resolve(isDbRetryBypassed())),
        ).resolves.toBe(true);
        expect(isDbRetryBypassed()).toBe(false);
    });

    it('действует на запрос, который стартует только в момент await (как у Prisma)', async () => {
        // PrismaPromise ничего не делает до первого then — запрос уходит при await
        const lazyQuery = {
            then(resolve: (bypassed: boolean) => void): void {
                resolve(isDbRetryBypassed());
            },
        } as unknown as Promise<boolean>;

        await expect(withoutDbRetry(() => lazyQuery)).resolves.toBe(true);
    });

    it('не задевает параллельные обращения', async () => {
        let release: () => void = () => undefined;
        const gate = new Promise<void>(resolve => {
            release = resolve;
        });
        const bypassed = withoutDbRetry(async () => {
            await gate;
            return isDbRetryBypassed();
        });

        const outside = isDbRetryBypassed();
        release();

        expect(outside).toBe(false);
        await expect(bypassed).resolves.toBe(true);
    });

    it('ошибка проходит наружу как есть', async () => {
        const error = new Error('нет связи');
        await expect(withoutDbRetry(() => Promise.reject(error))).rejects.toBe(
            error,
        );
    });
});

describe('настройки повтора', () => {
    const saved = process.env[DB_RETRY_ENV];
    afterEach(() => {
        if (saved === undefined) delete process.env[DB_RETRY_ENV];
        else process.env[DB_RETRY_ENV] = saved;
    });

    it("включён только при DB_RETRY='true'", () => {
        delete process.env[DB_RETRY_ENV];
        expect(isDbRetryEnabled()).toBe(false);
        process.env[DB_RETRY_ENV] = '1';
        expect(isDbRetryEnabled()).toBe(false);
        process.env[DB_RETRY_ENV] = 'true';
        expect(isDbRetryEnabled()).toBe(true);
    });

    it('время ожидания: число из окружения, иначе 20 с', () => {
        expect(resolveDbRetryMaxWaitMs('5000')).toBe(5000);
        for (const raw of [undefined, '', 'abc', '0', '-100']) {
            expect(resolveDbRetryMaxWaitMs(raw)).toBe(
                DB_RETRY_DEFAULT_MAX_WAIT_MS,
            );
        }
    });
});
