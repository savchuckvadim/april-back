import { DAY_STORE_LOCK_RELEASE_SCRIPT } from '../../day-store/services/day-store-lock.service';
import {
    describeTaskStoreLockHolder,
    formatTaskStoreLockValue,
    parseTaskStoreLockValue,
} from '../lib/task-store-lock-value.util';
import { KpiTaskStoreLockService } from '../services/task-store-lock.service';
import { DOMAIN } from './task-store.fixture';

const KEY = `kpi-task-store:lock:${DOMAIN}`;

const heldBy = (kind: 'delta' | 'full-reload'): string =>
    formatTaskStoreLockValue({ kind, startedAt: new Date() }, 'neighbour');

const setup = (
    answers: (string | null)[] = ['OK'],
    holder: string | null = null,
) => {
    const client = {
        set: jest.fn(() => Promise.resolve(answers.shift() ?? null)),
        get: jest.fn(() => Promise.resolve(holder)),
        exists: jest.fn(() => Promise.resolve(holder === null ? 0 : 1)),
        eval: jest.fn(() => Promise.resolve(1)),
    };
    return {
        service: new KpiTaskStoreLockService({
            getClient: () => client,
        } as never),
        client,
    };
};

describe('KpiTaskStoreLockService (замок хранилища задач портала)', () => {
    it('свой префикс, SET NX PX 2 минуты; снятие — Lua своим токеном', async () => {
        const { service, client } = setup();
        const lock = await service.acquire(DOMAIN, 'delta');
        expect(lock?.key).toBe(KEY);
        expect(client.set).toHaveBeenCalledWith(
            KEY,
            lock?.token,
            'PX',
            120_000,
            'NX',
        );
        expect(parseTaskStoreLockValue(lock?.token ?? '')?.kind).toBe('delta');
        if (lock) await service.release(lock);
        expect(client.eval).toHaveBeenCalledWith(
            DAY_STORE_LOCK_RELEASE_SCRIPT,
            1,
            KEY,
            lock?.token,
        );
    });

    it('занят и без ожидания — сразу null (фоновый проход пропускается)', async () => {
        const { service, client } = setup([null], heldBy('delta'));
        expect(await service.acquire(DOMAIN, 'full-reload')).toBeNull();
        expect(client.set).toHaveBeenCalledTimes(1);
    });

    it('ожидание: держит соседняя дочитка — ждём и берём, когда освободилась', async () => {
        const { service, client } = setup([null, null, 'OK'], heldBy('delta'));
        const lock = await service.acquire(DOMAIN, 'delta', {
            waitMs: 1_000,
            pollMs: 1,
            whileHeldBy: ['delta'],
        });
        expect(lock).not.toBeNull();
        expect(client.set).toHaveBeenCalledTimes(3);
        if (lock) await service.release(lock);
    });

    it('ожидание: держит полная перечитка — сразу null, не ждём минутами', async () => {
        const { service, client } = setup([null], heldBy('full-reload'));
        const lock = await service.acquire(DOMAIN, 'delta', {
            waitMs: 15_000,
            pollMs: 250,
            whileHeldBy: ['delta'],
        });
        expect(lock).toBeNull();
        expect(client.set).toHaveBeenCalledTimes(1);
    });

    it('держатель словами и чужой формат значения', () => {
        const now = new Date('2026-12-23T06:00:42Z');
        expect(
            describeTaskStoreLockHolder(
                {
                    kind: 'full-reload',
                    startedAt: new Date('2026-12-23T06:00:00Z'),
                },
                now,
            ),
        ).toBe('полная перечитка, идёт 42 с');
        expect(describeTaskStoreLockHolder(null, now)).toBe('другой проход');
        expect(parseTaskStoreLockValue('старый-uuid')).toBeNull();
        expect(parseTaskStoreLockValue('topup|1|x')).toBeNull();
    });
});
