import { UserInputException } from '@lib/core/filters/user-input.exception';
import type { RedisService } from '@lib/core/redis/redis.service';
import type { CabinetThrottle } from '../../infrastructure/cabinet-throttle';
import type { CabinetTelegramBindingRepository } from '../../persistence/cabinet-telegram-binding.repository';
import { CabinetTelegramInviteService } from '../cabinet-telegram-invite.service';
import { CabinetTelegramLinkService } from '../cabinet-telegram-link.service';
import type { ClientTelegramBotClient } from '../client-telegram-bot.client';

const PORTAL = {
    id: 12n,
    domain: 'company.bitrix24.ru',
    memberId: 'member-1',
    clientId: 5n,
    approvalStatus: null,
};
const CHAT = { chatId: 555n, username: 'anna', displayName: 'Анна' };
const WEEK_SECONDS = 7 * 86_400;

/** Redis в памяти: get/set/del — как у ioredis. */
function memoryRedis() {
    const store = new Map<string, string>();
    const set = jest.fn((...args: [string, string, string, number]) => {
        store.set(args[0], args[1]);
        return Promise.resolve('OK');
    });
    return {
        store,
        client: {
            set,
            get: jest.fn((key: string) =>
                Promise.resolve(store.get(key) ?? null),
            ),
            del: jest.fn((key: string) =>
                Promise.resolve(store.delete(key) ? 1 : 0),
            ),
        },
    };
}

describe('CabinetTelegramInviteService (ссылка от администратора April)', () => {
    let redis: ReturnType<typeof memoryRedis>;
    let upsertActive: jest.Mock;
    let isConfigured: jest.Mock;
    let botUsername: jest.Mock;
    let invites: CabinetTelegramInviteService;
    let links: CabinetTelegramLinkService;

    beforeEach(() => {
        redis = memoryRedis();
        upsertActive = jest
            .fn()
            .mockResolvedValue({ portal: { domain: PORTAL.domain } });
        isConfigured = jest.fn().mockResolvedValue(true);
        botUsername = jest.fn().mockResolvedValue('april_clients_bot');
        const bot = {
            isConfigured,
            botUsername,
        } as unknown as ClientTelegramBotClient;
        const redisService = {
            getClient: () => redis.client,
        } as unknown as RedisService;
        invites = new CabinetTelegramInviteService(bot, redisService);
        // Разбор /start общий — проверяем настоящим сервисом кодов.
        links = new CabinetTelegramLinkService(
            { upsertActive } as unknown as CabinetTelegramBindingRepository,
            bot,
            redisService,
            { hit: jest.fn(), reset: jest.fn() } as unknown as CabinetThrottle,
        );
    });

    it('24 знака без похожих букв, срок 7 дней, ссылка t.me', async () => {
        const issued = await invites.issue(PORTAL, { bitrixUserId: '7' });
        expect(issued.code).toMatch(/^[A-HJKMNP-Z2-9]{24}$/);
        expect(issued.deepLink).toBe(
            `https://t.me/april_clients_bot?start=${issued.code}`,
        );
        for (const [, , mode, ttl] of redis.client.set.mock.calls) {
            expect([mode, ttl]).toEqual(['EX', WEEK_SECONDS]);
        }
        const days = (Date.parse(issued.expiresAt) - Date.now()) / 86_400_000;
        expect(days).toBeGreaterThan(6.9);
    });

    it('открыл ссылку — чат привязан к человеку, второй раз не сработает', async () => {
        const { code } = await invites.issue(PORTAL, {
            bitrixUserId: '7',
            userId: 17n,
        });
        await expect(links.consumeCode(code, CHAT)).resolves.toEqual({
            domain: PORTAL.domain,
        });
        expect(upsertActive).toHaveBeenCalledWith(
            expect.objectContaining({
                portalId: 12n,
                chatId: 555n,
                bitrixUserId: '7',
                userId: 17n,
                source: 'admin',
            }),
        );
        await expect(links.consumeCode(code, CHAT)).resolves.toBeNull();
    });

    it('новая ссылка гасит прежнюю этого же человека, чужую — нет', async () => {
        const first = await invites.issue(PORTAL, { bitrixUserId: '7' });
        const other = await invites.issue(PORTAL, { bitrixUserId: '8' });
        const elsewhere = await invites.issue(
            { ...PORTAL, id: 13n },
            { bitrixUserId: '7' },
        );
        // Человека успели завести: теперь известна и учётка.
        const second = await invites.issue(PORTAL, {
            bitrixUserId: '7',
            userId: 17n,
        });
        await expect(links.consumeCode(first.code, CHAT)).resolves.toBeNull();
        for (const { code } of [other, elsewhere, second]) {
            await expect(links.consumeCode(code, CHAT)).resolves.not.toBeNull();
        }
    });

    it('истёкший, чужой и обрезанный код — null', async () => {
        const { code } = await invites.issue(PORTAL, { bitrixUserId: '7' });
        await expect(
            links.consumeCode(code.slice(0, 20), CHAT),
        ).resolves.toBeNull();
        await expect(
            links.consumeCode('ABCDEFGHJKMNPQRSTUVWXYZ2', CHAT),
        ).resolves.toBeNull();
        redis.store.clear(); // срок вышел
        await expect(links.consumeCode(code, CHAT)).resolves.toBeNull();
        expect(upsertActive).not.toHaveBeenCalled();
    });

    it('бот не подключён — понятный отказ, прежняя ссылка живёт', async () => {
        const { code } = await invites.issue(PORTAL, { bitrixUserId: '7' });
        isConfigured.mockResolvedValue(false);
        await expect(
            invites.issue(PORTAL, { bitrixUserId: '7' }),
        ).rejects.toBeInstanceOf(UserInputException);
        await expect(links.consumeCode(code, CHAT)).resolves.not.toBeNull();
    });

    it('имя бота неизвестно — код есть, ссылки нет', async () => {
        botUsername.mockResolvedValue(null);
        const issued = await invites.issue(PORTAL, { userId: 17n });
        expect(issued.deepLink).toBeNull();
        expect(issued.code).toHaveLength(24);
    });

    it('человек не указан — отказ', async () => {
        await expect(invites.issue(PORTAL, {})).rejects.toBeInstanceOf(
            UserInputException,
        );
        expect(redis.client.set).not.toHaveBeenCalled();
    });
});
