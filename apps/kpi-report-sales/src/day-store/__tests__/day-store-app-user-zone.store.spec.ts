import { Logger } from '@nestjs/common';
import { DAY_STORE_TOP_UP_ZONE } from '../constants/day-store.const';
import { UNKNOWN_APP_USER_ZONE } from '../lib/day-store-top-up-margin.util';
import { DayStoreAppUserZoneStore } from '../services/day-store-app-user-zone.store';

const DOMAIN = 'april-garant.bitrix24.ru';
const KEY = `kpi-day-store:app-user-zone:${DOMAIN}`;
const HOUR_SECONDS = 60 * 60;
const UNSET = { zone: DAY_STORE_TOP_UP_ZONE.unset };

/** Redis в памяти: get/set как у ioredis. */
const setup = (initial: Record<string, string> = {}) => {
    const memory = new Map<string, string>(Object.entries(initial));
    const client = {
        get: jest.fn((key: string) => Promise.resolve(memory.get(key) ?? null)),
        set: jest.fn((key: string, value: string) => {
            memory.set(key, value);
            return Promise.resolve('OK');
        }),
    };
    const store = new DayStoreAppUserZoneStore({
        getClient: () => client,
    } as never);
    return { store, client, memory };
};

const usersWith = (result: unknown) => ({
    getCurrent: jest.fn(() => Promise.resolve({ result })),
});

const spyWarn = () =>
    jest.spyOn(Logger.prototype, 'warn').mockImplementation(() => undefined);

describe('DayStoreAppUserZoneStore', () => {
    let warn: ReturnType<typeof spyWarn>;

    beforeEach(() => {
        warn = spyWarn();
    });

    afterEach(() => warn.mockRestore());

    it('пустой TIME_ZONE — «не задан»; в кэш на час вместе с ID пользователя', async () => {
        const { store, client } = setup();
        const users = usersWith({ ID: '1', TIME_ZONE: '' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(UNSET);
        expect(users.getCurrent).toHaveBeenCalledTimes(1);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            JSON.stringify({ ID: '1', TIME_ZONE: '' }),
            'EX',
            HOUR_SECONDS,
        );
        expect(warn).not.toHaveBeenCalled();
    });

    it('кэш на 1 час: второй вызов — без запроса в Битрикс', async () => {
        const { store, client } = setup();
        const users = usersWith({ ID: 1, TIME_ZONE: 'Asia/Yekaterinburg' });
        const first = await store.zoneOf(DOMAIN, users as never);
        const second = await store.zoneOf(DOMAIN, users as never);
        expect(first).toEqual({
            zone: DAY_STORE_TOP_UP_ZONE.user,
            timeZone: 'Asia/Yekaterinburg',
        });
        expect(second).toEqual(first);
        expect(users.getCurrent).toHaveBeenCalledTimes(1);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            JSON.stringify({ ID: '1', TIME_ZONE: 'Asia/Yekaterinburg' }),
            'EX',
            HOUR_SECONDS,
        );
    });

    it('час истёк, учётка приложения сменилась — новый ID и пояс в кэше', async () => {
        const { store, memory } = setup({
            [KEY]: JSON.stringify({ ID: '1', TIME_ZONE: 'Asia/Yekaterinburg' }),
        });
        const users = usersWith({ ID: '2', TIME_ZONE: '' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual({
            zone: DAY_STORE_TOP_UP_ZONE.user,
            timeZone: 'Asia/Yekaterinburg',
        });
        expect(users.getCurrent).not.toHaveBeenCalled();
        memory.delete(KEY); // TTL вышел
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(UNSET);
        expect(memory.get(KEY)).toBe(
            JSON.stringify({ ID: '2', TIME_ZONE: '' }),
        );
    });

    it('кэш у каждого портала свой', async () => {
        const { store } = setup();
        const users = usersWith({ ID: '1', TIME_ZONE: '' });
        await store.zoneOf(DOMAIN, users as never);
        await store.zoneOf('other.bitrix24.ru', users as never);
        expect(users.getCurrent).toHaveBeenCalledTimes(2);
    });

    it('сбой user.current — «не известен», без кэша, warn; следующий раз спрашиваем снова', async () => {
        const { store, client } = setup();
        const users = {
            getCurrent: jest.fn(() =>
                Promise.reject(new Error('expired_token')),
            ),
        };
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(
            UNKNOWN_APP_USER_ZONE,
        );
        expect(client.set).not.toHaveBeenCalled();
        expect(String(warn.mock.calls[0][0])).toContain('expired_token');
        await store.zoneOf(DOMAIN, users as never);
        expect(users.getCurrent).toHaveBeenCalledTimes(2);
    });

    it('в ответе нет TIME_ZONE — «не известен», без кэша', async () => {
        const { store, client } = setup();
        const users = usersWith({ ID: '1', NAME: 'Приложение' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(
            UNKNOWN_APP_USER_ZONE,
        );
        expect(client.set).not.toHaveBeenCalled();
    });

    it('неизвестное имя пояса — «не известен», без кэша', async () => {
        const { store, client } = setup();
        const users = usersWith({ ID: '1', TIME_ZONE: 'Mars/Olympus' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(
            UNKNOWN_APP_USER_ZONE,
        );
        expect(client.set).not.toHaveBeenCalled();
    });

    it('в ответе нет ID — пояс берётся, но в кэш не кладётся', async () => {
        const { store, client } = setup();
        const users = usersWith({ TIME_ZONE: 'Europe/Samara' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual({
            zone: DAY_STORE_TOP_UP_ZONE.user,
            timeZone: 'Europe/Samara',
        });
        expect(client.set).not.toHaveBeenCalled();
    });

    it('копия в кэше без ID — спрашиваем Битрикс заново', async () => {
        const { store } = setup({
            [KEY]: JSON.stringify({ TIME_ZONE: 'Europe/Samara' }),
        });
        const users = usersWith({ ID: '1', TIME_ZONE: '' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(UNSET);
        expect(users.getCurrent).toHaveBeenCalledTimes(1);
    });

    it('Redis не ответил — пояс всё равно из user.current', async () => {
        const { store, client } = setup();
        client.get.mockRejectedValueOnce(new Error('нет связи'));
        client.set.mockRejectedValueOnce(new Error('нет связи'));
        const users = usersWith({ ID: '1', TIME_ZONE: '' });
        expect(await store.zoneOf(DOMAIN, users as never)).toEqual(UNSET);
    });

    it('битая копия в кэше — спрашиваем Битрикс заново', async () => {
        const { store } = setup({ [KEY]: '{' });
        const users = usersWith({ ID: '1', TIME_ZONE: '' });
        await store.zoneOf(DOMAIN, users as never);
        expect(users.getCurrent).toHaveBeenCalledTimes(1);
    });
});
