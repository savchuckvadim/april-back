import { BadRequestException } from '@nestjs/common';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import type { PortalKeyName } from '@lib/portal-lib/store/keys/portal-key.const';
import {
    BitrixServiceFactory,
    BxAuthType,
} from '@/modules/bitrix/bitrix-service.factory';
import { CabinetPortalKeysService } from '../cabinet-portal-keys.service';
import { BitrixWebhookProbe } from '../bitrix-webhook.probe';

type KeysMock = jest.Mocked<Pick<PortalKeysService, 'get' | 'set'>>;
type FactoryMock = jest.Mocked<Pick<BitrixServiceFactory, 'create'>>;

const TARGET = { portalId: 12, domain: 'april-dev.bitrix24.ru' };
const HOOK = 'https://april-dev.bitrix24.ru/rest/1/abcdef123456/';

describe('CabinetPortalKeysService', () => {
    let keys: KeysMock;
    let factory: FactoryMock;
    let call: jest.Mock;
    let service: CabinetPortalKeysService;
    let stored: Partial<Record<PortalKeyName, string | null>>;

    beforeEach(() => {
        stored = { nestKey: null, vibeKey: null };
        keys = {
            get: jest.fn((_id: number, name: PortalKeyName) =>
                Promise.resolve(stored[name] ?? null),
            ),
            set: jest.fn((_id: number, name: PortalKeyName, value: string) => {
                stored[name] = value;
                return Promise.resolve();
            }),
        } as unknown as KeysMock;
        call = jest
            .fn()
            .mockResolvedValue({ result: { ID: '1', ADMIN: true } });
        factory = {
            create: jest.fn().mockResolvedValue({ api: { call } } as never),
        };
        service = new CabinetPortalKeysService(
            keys as unknown as PortalKeysService,
            new BitrixWebhookProbe(factory as unknown as BitrixServiceFactory),
        );
    });

    it('состояние: ключи не отдаются, у вебхука виден только хвост', async () => {
        stored = { nestKey: 'rest/1/abcdef123456', vibeKey: 'vibe-secret-123' };

        await expect(service.state(TARGET)).resolves.toEqual({
            webhook: { set: true, masked: 'rest/1/…3456' },
            vibeKey: { set: true },
        });
    });

    it('вебхук проверяется вызовом profile и пишется в nestKey путём', async () => {
        const result = await service.save(TARGET, { webhook: HOOK });

        expect(factory.create).toHaveBeenCalledWith(
            { domain: TARGET.domain, key: 'rest/1/abcdef123456' },
            BxAuthType.HOOK,
        );
        expect(call).toHaveBeenCalledWith('profile', {});
        expect(keys.set).toHaveBeenCalledWith(
            12,
            'nestKey',
            'rest/1/abcdef123456',
        );
        expect(result.webhook.set).toBe(true);
    });

    it('Битрикс24 не принял вебхук → 400, ничего не сохраняется', async () => {
        call.mockRejectedValue(new Error('NO_AUTH_FOUND'));

        await expect(
            service.save(TARGET, { webhook: HOOK }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(keys.set).not.toHaveBeenCalled();
    });

    it('вебхук чужого портала → 400 без вызова Битрикса', async () => {
        await expect(
            service.save(TARGET, {
                webhook: 'https://other.bitrix24.ru/rest/1/abc/',
            }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(factory.create).not.toHaveBeenCalled();
    });

    it('ключ VibeCode сохраняется без вебхука', async () => {
        await service.save(TARGET, { vibeKey: '  vibe-secret-123  ' });

        expect(keys.set).toHaveBeenCalledWith(12, 'vibeKey', 'vibe-secret-123');
        expect(factory.create).not.toHaveBeenCalled();
    });

    it('ключ VibeCode с пробелами → 400', async () => {
        await expect(
            service.save(TARGET, { vibeKey: 'vibe key with spaces' }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('пустой запрос → 400', async () => {
        await expect(
            service.save(TARGET, { webhook: ' ', vibeKey: '' }),
        ).rejects.toBeInstanceOf(BadRequestException);
    });

    it('неверный вебхук не даёт сохранить и ключ VibeCode из того же запроса', async () => {
        await expect(
            service.save(TARGET, {
                webhook: 'abc',
                vibeKey: 'vibe-secret-123',
            }),
        ).rejects.toBeInstanceOf(BadRequestException);
        expect(keys.set).not.toHaveBeenCalled();
    });
});
