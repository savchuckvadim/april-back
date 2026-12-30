import { TelegramService } from '@lib/telegram';
import { RedisService } from '@/core/redis/redis.service';
import { MarketplaceVendorNotifierService } from '../services/marketplace-vendor-notifier.service';

function setup({ withTelegram = true } = {}) {
    const telegram = { sendMessage: jest.fn().mockResolvedValue(undefined) };
    const redis = { set: jest.fn().mockResolvedValue('OK') };
    const service = new MarketplaceVendorNotifierService(
        { getClient: () => redis } as unknown as RedisService,
        withTelegram ? (telegram as unknown as TelegramService) : undefined,
    );
    return { service, telegram, redis };
}

describe('MarketplaceVendorNotifierService (сообщения вендору)', () => {
    it('отправляет сообщение в Telegram', async () => {
        const { service, telegram } = setup();
        await service.notify('Новая заявка');
        expect(telegram.sendMessage).toHaveBeenCalledWith('Новая заявка');
    });

    it('сбой Telegram не роняет вызвавшего', async () => {
        const { service, telegram } = setup();
        telegram.sendMessage.mockRejectedValue(new Error('нет сети'));
        await expect(service.notify('текст')).resolves.toBeUndefined();
    });

    it('без Telegram молча пропускает отправку', async () => {
        const { service } = setup({ withTelegram: false });
        await expect(service.notify('текст')).resolves.toBeUndefined();
    });

    it('повторяющийся повод — одно сообщение в сутки', async () => {
        const { service, telegram, redis } = setup();
        redis.set.mockResolvedValueOnce('OK').mockResolvedValueOnce(null);

        await service.notifyDaily('portal-renamed:2', 'переименован');
        await service.notifyDaily('portal-renamed:2', 'переименован');

        expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
        expect(redis.set).toHaveBeenCalledWith(
            'mp:notify:portal-renamed:2',
            '1',
            'EX',
            24 * 3600,
            'NX',
        );
    });

    it('Redis недоступен — сообщение всё равно уходит', async () => {
        const { service, telegram, redis } = setup();
        redis.set.mockRejectedValue(new Error('redis down'));

        await service.notifyDaily('portal-renamed:2', 'переименован');

        expect(telegram.sendMessage).toHaveBeenCalledTimes(1);
    });
});
