import { Logger } from '@nestjs/common';
import {
    DIGEST_BUILD_LOCK_RELEASE_SCRIPT,
    DIGEST_BUILD_LOCK_RENEW_SCRIPT,
    DigestBuildLockService,
} from '../services/digest-build-lock.service';

/**
 * Замки частей дня в Redis: SET NX PX пачкой одним пайплайном (занятые —
 * не взяты), продление и снятие — только своим токеном и только взятых.
 */

const DOMAIN = 'garantservisvoronezh.bitrix24.ru';
const PREFIX = `kpi-digest:build-lock:${DOMAIN}:`;

type Command = [string, ...unknown[]];

/**
 * Клиент Redis с пайплайном: команды записываются, ответы — по очереди
 * (Error — пайплайн падает целиком).
 */
function setup(replies: (unknown[] | Error)[] = []) {
    const executed: Command[][] = [];
    const client = {
        pipeline: () => {
            const commands: Command[] = [];
            const pipeline = {
                set: (...args: unknown[]) => {
                    commands.push(['set', ...args]);
                    return pipeline;
                },
                eval: (...args: unknown[]) => {
                    commands.push(['eval', ...args]);
                    return pipeline;
                },
                exec: () => {
                    executed.push(commands);
                    const answers = replies.shift() ?? commands.map(() => 1);
                    if (answers instanceof Error) {
                        return Promise.reject(answers);
                    }
                    return Promise.resolve(
                        answers.map(answer => [null, answer]),
                    );
                },
            };
            return pipeline;
        },
    };
    const redis = { getClient: () => client };
    return { service: new DigestBuildLockService(redis as never), executed };
}

describe('DigestBuildLockService', () => {
    afterEach(() => jest.useRealTimers());

    it('пачкой SET NX PX на минуту одним токеном; занятые соседом — не взяты', async () => {
        const { service, executed } = setup([['OK', null, 'OK']]);

        const lock = await service.acquire(DOMAIN, ['a', 'b', 'c']);

        expect(executed[0]).toEqual([
            ['set', `${PREFIX}a`, lock.token, 'PX', 60_000, 'NX'],
            ['set', `${PREFIX}b`, lock.token, 'PX', 60_000, 'NX'],
            ['set', `${PREFIX}c`, lock.token, 'PX', 60_000, 'NX'],
        ]);
        expect(lock.names).toEqual(['a', 'c']);
        expect(lock.keys).toEqual([`${PREFIX}a`, `${PREFIX}c`]);
        await service.release(lock);
    });

    it('ни одной свободной части — пустой замок без продления', async () => {
        const { service } = setup([[null]]);

        const lock = await service.acquire(DOMAIN, ['a']);

        expect(lock.names).toEqual([]);
        expect(lock.renewTimer).toBeUndefined();
    });

    it('снятие — только взятых и своим токеном', async () => {
        const { service, executed } = setup([['OK', null]]);
        const lock = await service.acquire(DOMAIN, ['a', 'b']);

        await service.release(lock);

        expect(executed[1]).toEqual([
            [
                'eval',
                DIGEST_BUILD_LOCK_RELEASE_SCRIPT,
                1,
                `${PREFIX}a`,
                lock.token,
            ],
        ]);
    });

    it('пока сборка идёт — продление каждые 20 с своим токеном; после снятия — нет', async () => {
        jest.useFakeTimers();
        const { service, executed } = setup([['OK']]);
        const lock = await service.acquire(DOMAIN, ['a']);

        await jest.advanceTimersByTimeAsync(20_000);
        expect(executed[1]).toEqual([
            [
                'eval',
                DIGEST_BUILD_LOCK_RENEW_SCRIPT,
                1,
                `${PREFIX}a`,
                lock.token,
                '60000',
            ],
        ]);

        await service.release(lock);
        const count = executed.length;
        await jest.advanceTimersByTimeAsync(60_000);
        expect(executed).toHaveLength(count);
    });

    it('продление вернуло 0 у всех — warn и больше не продлевает', async () => {
        jest.useFakeTimers();
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { service, executed } = setup([['OK'], [0]]);
        const lock = await service.acquire(DOMAIN, ['a']);

        await jest.advanceTimersByTimeAsync(20_000);
        expect(warn).toHaveBeenCalledWith(
            expect.stringContaining('уже не наши'),
        );
        const count = executed.length;
        await jest.advanceTimersByTimeAsync(60_000);
        expect(executed).toHaveLength(count);

        warn.mockRestore();
        await service.release(lock);
    });

    it('пайплайн упал после части SET NX — всё запрошенное снимается своим токеном, ошибка наверх', async () => {
        const { service, executed } = setup([new Error('connection reset')]);

        await expect(service.acquire(DOMAIN, ['a', 'b'])).rejects.toThrow(
            'connection reset',
        );

        const token = executed[0][0][2];
        expect(executed[1]).toEqual([
            ['eval', DIGEST_BUILD_LOCK_RELEASE_SCRIPT, 1, `${PREFIX}a`, token],
            ['eval', DIGEST_BUILD_LOCK_RELEASE_SCRIPT, 1, `${PREFIX}b`, token],
        ]);
    });

    it('остановка процесса снимает свои живые замки; снятые раньше — нет', async () => {
        const { service, executed } = setup([['OK'], ['OK']]);
        const live = await service.acquire(DOMAIN, ['a']);
        const done = await service.acquire(DOMAIN, ['b']);
        await service.release(done);
        const before = executed.length;

        await service.onModuleDestroy();

        expect(executed.slice(before)).toEqual([
            [
                [
                    'eval',
                    DIGEST_BUILD_LOCK_RELEASE_SCRIPT,
                    1,
                    `${PREFIX}a`,
                    live.token,
                ],
            ],
        ]);
    });

    it('пустой список частей — без обращения к Redis', async () => {
        const { service, executed } = setup();

        const lock = await service.acquire(DOMAIN, []);

        expect(lock.names).toEqual([]);
        expect(executed).toEqual([]);
    });
});
