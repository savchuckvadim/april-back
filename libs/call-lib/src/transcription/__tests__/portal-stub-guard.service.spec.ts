import { Logger } from '@nestjs/common';
import {
    PORTAL_STUB_LIMIT,
    PORTAL_STUB_WINDOW_SEC,
    PortalStubGuard,
    portalStubKeys,
    type PortalStubCall,
} from '../provider/portal-stub-guard.service';
import { PortalStubTranscriptError } from '../provider/portal-stub.errors';
import { yandexGuardKeys } from '../provider/yandex-submission-guard.service';
import { makeGuard } from './yandex-fake-redis.fixture';

const STUB = 'Пожалуйста подождите завершение обработки';
const CALL: PortalStubCall = {
    key: 'gsr.bitrix24.ru:622561',
    domain: 'gsr.bitrix24.ru',
    label: 'из дела 622561',
};

const makeStubGuard = () => {
    const { redis, guard } = makeGuard();
    return {
        redis,
        yandex: guard,
        stub: new PortalStubGuard(redis.service(), guard),
    };
};

/** Предупреждение, ушедшее в Telegram: логгер получил контекст с telegram: true. */
const telegramWarnings = (warn: jest.SpyInstance): unknown[][] =>
    (warn.mock.calls as unknown[][]).filter(
        call =>
            typeof call[1] === 'object' &&
            call[1] !== null &&
            (call[1] as { telegram?: boolean }).telegram === true,
    );

describe('PortalStubGuard', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
    });

    afterEach(() => jest.restoreAllMocks());

    it('обычный текст проходит без учёта и записей в Redis', async () => {
        const { stub, redis } = makeStubGuard();
        await expect(
            stub.assertNotStub('Здравствуйте, это компания Альфа', CALL),
        ).resolves.toBeUndefined();
        expect(redis.values.size).toBe(0);
    });

    it('заглушка — отказ PortalStubTranscriptError, счёт идёт с единицы, срок 72 часа', async () => {
        const { stub, redis } = makeStubGuard();
        await expect(stub.assertNotStub(STUB, CALL)).rejects.toBeInstanceOf(
            PortalStubTranscriptError,
        );
        expect(redis.values.get(portalStubKeys.count(CALL.key))).toBe('1');
        expect(redis.ttl.get(portalStubKeys.count(CALL.key))).toBe(
            PORTAL_STUB_WINDOW_SEC,
        );
        expect(PORTAL_STUB_WINDOW_SEC).toBe(72 * 3600);
    });

    it('первые две заглушки — только предупреждение в журнал, без Telegram; звонок ещё берётся', async () => {
        const { stub } = makeStubGuard();
        await expect(stub.assertNotStub(STUB, CALL)).rejects.toThrow(
            'попытка 1 из 3',
        );
        await expect(stub.assertNotStub(STUB, CALL)).rejects.toThrow(
            'попытка 2 из 3',
        );
        expect(telegramWarnings(warn)).toHaveLength(0);
        expect((await stub.exhaustedKeys([CALL.key])).has(CALL.key)).toBe(
            false,
        );
    });

    it('третья заглушка подряд — одно предупреждение в Telegram и звонок больше не берётся', async () => {
        const { stub } = makeStubGuard();
        for (let i = 0; i < PORTAL_STUB_LIMIT; i++) {
            await expect(stub.assertNotStub(STUB, CALL)).rejects.toBeInstanceOf(
                PortalStubTranscriptError,
            );
        }
        const alerts = telegramWarnings(warn);
        expect(alerts).toHaveLength(1);
        expect(alerts[0][0]).toContain(
            'Портал отдаёт заглушку вместо записи звонка из дела 622561 (gsr.bitrix24.ru)',
        );
        expect(alerts[0][0]).toContain('разбор не выполнен');
        expect(alerts[0][1]).toMatchObject({
            telegram: true,
            domain: CALL.domain,
            call: CALL.key,
        });
        expect((await stub.exhaustedKeys([CALL.key])).has(CALL.key)).toBe(true);
    });

    it('четвёртая и дальше — тревоги нет, предупреждение только в журнале', async () => {
        const { stub } = makeStubGuard();
        for (let i = 0; i < PORTAL_STUB_LIMIT + 2; i++) {
            await expect(stub.assertNotStub(STUB, CALL)).rejects.toBeInstanceOf(
                PortalStubTranscriptError,
            );
        }
        expect(telegramWarnings(warn)).toHaveLength(1);
    });

    it('сообщение об отказе на лимите говорит, что повторные попытки остановлены', async () => {
        const { stub } = makeStubGuard();
        let last: unknown;
        for (let i = 0; i < PORTAL_STUB_LIMIT; i++) {
            last = await stub
                .assertNotStub(STUB, CALL)
                .catch((error: unknown) => error);
        }
        expect((last as Error).message).toContain(
            'повторные попытки остановлены',
        );
        expect((last as PortalStubTranscriptError).attempt).toBe(3);
    });

    it('счёт ведётся по каждому звонку отдельно', async () => {
        const { stub } = makeStubGuard();
        const other: PortalStubCall = { ...CALL, key: 'gsr.bitrix24.ru:1' };
        for (let i = 0; i < PORTAL_STUB_LIMIT; i++) {
            await stub.assertNotStub(STUB, CALL).catch(() => undefined);
        }
        await stub.assertNotStub(STUB, other).catch(() => undefined);
        const exhausted = await stub.exhaustedKeys([CALL.key, other.key]);
        expect([...exhausted]).toEqual([CALL.key]);
    });

    it('сохранённая операция Яндекса по звонку забывается: следующая попытка отправит запись заново', async () => {
        const { stub, redis } = makeStubGuard();
        redis.values.set(
            yandexGuardKeys.operation(CALL.key),
            JSON.stringify({
                operationId: 'op-1',
                channels: 1,
                objectKey: null,
            }),
        );
        await stub.assertNotStub(STUB, CALL).catch(() => undefined);
        expect(redis.values.has(yandexGuardKeys.operation(CALL.key))).toBe(
            false,
        );
    });

    it('счётчик отправок в Яндекс заглушки не трогают', async () => {
        const { stub, redis } = makeStubGuard();
        redis.values.set(yandexGuardKeys.sends(CALL.key), '2');
        for (let i = 0; i < PORTAL_STUB_LIMIT; i++) {
            await stub.assertNotStub(STUB, CALL).catch(() => undefined);
        }
        expect(redis.values.get(yandexGuardKeys.sends(CALL.key))).toBe('2');
    });

    it('пустой список ключей — пустой набор без обращения к Redis', async () => {
        const { stub, redis } = makeStubGuard();
        expect((await stub.exhaustedKeys([])).size).toBe(0);
        expect(redis.mget).not.toHaveBeenCalled();
    });

    it('«прошло 72 часа» — ключ истёк, звонок снова берётся', async () => {
        const { stub, redis } = makeStubGuard();
        for (let i = 0; i < PORTAL_STUB_LIMIT; i++) {
            await stub.assertNotStub(STUB, CALL).catch(() => undefined);
        }
        redis.values.delete(portalStubKeys.count(CALL.key));
        expect((await stub.exhaustedKeys([CALL.key])).size).toBe(0);
    });
});
