import type {
    CallPageLeadCheck,
    CallPageLeadPayload,
    CallPageLeadService,
} from '@lib/call-lib';
import type { RequesterAccess } from '../../domain/access/perimeter.util';
import type { RequesterAccessService } from '../../domain/access/requester-access.service';
import { CallPageViewerResolver } from '../call-page-viewer.resolver';

const DOMAIN = 'gsr.bitrix24.ru';

const PAYLOAD: CallPageLeadPayload = {
    v: 1,
    d: DOMAIN,
    u: '10',
    r: 'leader',
    t: '10245',
    e: 1_790_000_000,
};

function build(check: CallPageLeadCheck, access: RequesterAccess) {
    const leads = { verify: jest.fn(() => check) };
    const accessService = { resolve: jest.fn(() => Promise.resolve(access)) };
    const resolver = new CallPageViewerResolver(
        leads as unknown as CallPageLeadService,
        accessService as unknown as RequesterAccessService,
    );
    return { resolver, leads, accessService };
}

const OK: CallPageLeadCheck = { status: 'ok', payload: PAYLOAD };
const LEADER: RequesterAccess = { role: 'op', visibleManagerIds: ['447'] };
const MANAGER: RequesterAccess = { role: 'manager', visibleManagerIds: ['10'] };

describe('CallPageViewerResolver', () => {
    it('действующий ключ руководителя — руководитель; роль — по структуре сейчас', async () => {
        const { resolver, leads, accessService } = build(OK, LEADER);

        await expect(
            resolver.isLeader(DOMAIN, 'call', 'lead', 1_000),
        ).resolves.toBe(true);
        expect(leads.verify).toHaveBeenCalledWith('call', 'lead', 1_000);
        expect(accessService.resolve).toHaveBeenCalledWith(DOMAIN, '10');
    });

    it('ключ выпущен руководителю, но сейчас он менеджер — не руководитель', async () => {
        const { resolver } = build(OK, MANAGER);
        await expect(resolver.isLeader(DOMAIN, 'call', 'lead')).resolves.toBe(
            false,
        );
    });

    it('суперпользователь — руководитель', async () => {
        const { resolver } = build(OK, {
            role: 'manager',
            visibleManagerIds: [],
            isSuperUser: true,
        });
        await expect(resolver.isLeader(DOMAIN, 'call', 'lead')).resolves.toBe(
            true,
        );
    });

    it('ключа нет или пустой — не руководитель, ключ и структура не читаются', async () => {
        const { resolver, leads, accessService } = build(OK, LEADER);
        await expect(
            resolver.isLeader(DOMAIN, 'call', undefined),
        ).resolves.toBe(false);
        await expect(resolver.isLeader(DOMAIN, 'call', '')).resolves.toBe(
            false,
        );
        expect(leads.verify).not.toHaveBeenCalled();
        expect(accessService.resolve).not.toHaveBeenCalled();
    });

    it('поддельный или просроченный ключ — не руководитель, без ошибки', async () => {
        const invalid = build({ status: 'invalid' }, LEADER);
        await expect(
            invalid.resolver.isLeader(DOMAIN, 'call', 'lead'),
        ).resolves.toBe(false);
        const expired = build({ status: 'expired', payload: PAYLOAD }, LEADER);
        await expect(
            expired.resolver.isLeader(DOMAIN, 'call', 'lead'),
        ).resolves.toBe(false);
        expect(expired.accessService.resolve).not.toHaveBeenCalled();
    });

    it('ключ другого портала — не руководитель', async () => {
        const { resolver, accessService } = build(OK, LEADER);
        await expect(
            resolver.isLeader('other.bitrix24.ru', 'call', 'lead'),
        ).resolves.toBe(false);
        expect(accessService.resolve).not.toHaveBeenCalled();
    });
});
