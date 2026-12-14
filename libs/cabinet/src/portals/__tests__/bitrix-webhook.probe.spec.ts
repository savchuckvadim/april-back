import {
    BitrixServiceFactory,
    BxAuthType,
} from '@/modules/bitrix/bitrix-service.factory';
import { BitrixWebhookProbe } from '../bitrix-webhook.probe';

describe('BitrixWebhookProbe', () => {
    let call: jest.Mock;
    let factory: jest.Mocked<Pick<BitrixServiceFactory, 'create'>>;
    let probe: BitrixWebhookProbe;

    beforeEach(() => {
        call = jest.fn();
        factory = {
            create: jest.fn().mockResolvedValue({ api: { call } } as never),
        };
        probe = new BitrixWebhookProbe(
            factory as unknown as BitrixServiceFactory,
        );
    });

    it('вызывает profile вебхуком и отдаёт владельца', async () => {
        call.mockResolvedValue({
            result: { ID: '7', NAME: 'Иван', LAST_NAME: 'Петров', ADMIN: true },
        });

        await expect(
            probe.probe('p.bitrix24.ru', 'rest/7/abc'),
        ).resolves.toEqual({ id: 7, name: 'Иван Петров', isAdmin: true });
        expect(factory.create).toHaveBeenCalledWith(
            { domain: 'p.bitrix24.ru', key: 'rest/7/abc' },
            BxAuthType.HOOK,
        );
        expect(call).toHaveBeenCalledWith('profile', {});
    });

    it('ADMIN не true → не администратор', async () => {
        call.mockResolvedValue({ result: { ID: '7', NAME: 'Иван' } });

        expect((await probe.probe('p.bitrix24.ru', 'rest/7/abc')).isAdmin).toBe(
            false,
        );
    });

    it('неактивный пользователь ([] вместо объекта) → ошибка', async () => {
        call.mockResolvedValue({ result: [] });

        await expect(
            probe.probe('p.bitrix24.ru', 'rest/7/abc'),
        ).rejects.toThrow('неактивен');
    });

    it('ошибка Битрикса пробрасывается', async () => {
        call.mockRejectedValue(new Error('NO_AUTH_FOUND'));

        await expect(
            probe.probe('p.bitrix24.ru', 'rest/7/abc'),
        ).rejects.toThrow('NO_AUTH_FOUND');
    });
});
