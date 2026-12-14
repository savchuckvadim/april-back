import { PortalService } from '@lib/portal-lib/portal/portal.service';
import { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalKeysService } from '@lib/portal-lib/store/keys/portal-keys.service';
import { BitrixWebhookProbe } from '../../../portals/bitrix-webhook.probe';
import { PortalWebhookCheckService } from '../portal-webhook-check.service';

type KeysMock = jest.Mocked<Pick<PortalKeysService, 'get'>>;
type ProbeMock = jest.Mocked<Pick<BitrixWebhookProbe, 'probe'>>;
type PortalsMock = jest.Mocked<Pick<PortalService, 'getPortalByDomain'>>;

const TARGET = { portalId: 12, domain: 'april-dev.bitrix24.ru' };
const ADMIN = { id: 1, name: 'Иван Петров', isAdmin: true };

describe('PortalWebhookCheckService', () => {
    let keys: KeysMock;
    let probe: ProbeMock;
    let portals: PortalsMock;
    let service: PortalWebhookCheckService;

    const laravelKey = (key: string) =>
        portals.getPortalByDomain.mockResolvedValue({ key } as IPortal);

    beforeEach(() => {
        keys = { get: jest.fn().mockResolvedValue('rest/1/abcdef123456') };
        probe = { probe: jest.fn().mockResolvedValue(ADMIN) };
        portals = {
            getPortalByDomain: jest
                .fn()
                .mockResolvedValue({ key: 'rest/1/abcdef123456/' } as IPortal),
        };
        service = new PortalWebhookCheckService(
            keys as unknown as PortalKeysService,
            probe as unknown as BitrixWebhookProbe,
            portals as unknown as PortalService,
        );
    });

    it('вебхук администратора, совпадает с Laravel (слеш на конце не важен)', async () => {
        const result = await service.check(TARGET);

        expect(keys.get).toHaveBeenCalledWith(12, 'nestKey');
        expect(probe.probe).toHaveBeenCalledWith(
            'april-dev.bitrix24.ru',
            'rest/1/abcdef123456',
        );
        expect(result).toMatchObject({
            status: 'ok',
            masked: 'rest/1/…3456',
            owner: ADMIN,
            legacy: 'same',
        });
    });

    it('отличается от Laravel → different (после выкладки поменяется)', async () => {
        laravelKey('rest/1/oldcode');

        expect((await service.check(TARGET)).legacy).toBe('different');
    });

    it('вебхук не администратора → not_admin', async () => {
        probe.probe.mockResolvedValue({ ...ADMIN, isAdmin: false });

        expect((await service.check(TARGET)).status).toBe('not_admin');
    });

    it('Битрикс24 не принял → rejected без владельца', async () => {
        probe.probe.mockRejectedValue(new Error('NO_AUTH_FOUND'));

        const result = await service.check(TARGET);

        expect(result.status).toBe('rejected');
        expect(result.owner).toBeNull();
    });

    it('nestKey пуст → not_set, Битрикс не вызывается', async () => {
        keys.get.mockResolvedValue(null);

        const result = await service.check(TARGET);

        expect(result.status).toBe('not_set');
        expect(result.legacy).toBe('different');
        expect(probe.probe).not.toHaveBeenCalled();
    });

    it('в nestKey не вебхук → not_webhook', async () => {
        keys.get.mockResolvedValue('sk_live_123');

        expect((await service.check(TARGET)).status).toBe('not_webhook');
        expect(probe.probe).not.toHaveBeenCalled();
    });

    it('Laravel не ответил → unknown; в Laravel ключа нет → missing', async () => {
        portals.getPortalByDomain.mockRejectedValueOnce(new Error('down'));
        expect((await service.check(TARGET)).legacy).toBe('unknown');

        laravelKey('');
        expect((await service.check(TARGET)).legacy).toBe('missing');
    });
});
