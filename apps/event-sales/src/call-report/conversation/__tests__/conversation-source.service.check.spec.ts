import { conversationCheckCacheKey } from '../conversation-check.cache';
import {
    type ModelHandler,
    fakeRedis,
    pairOf,
    permanentError,
    transientError,
    verdict,
} from './conversation-model.fixture';
import {
    DOMAIN,
    MODE_ON,
    chainRows,
    makeConversationService,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * ConversationSourceService.resolve — сбои модели и повтор запроса. Тревогу о
 * сбое модели отсюда не шлём. Хранилище, шлюз и Redis подставные.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

/** Обработчик: первые `failures` запросов падают с ошибкой `error()`, дальше — «да». */
const failingFirst =
    (failures: number, error: () => Error): ModelHandler =>
    (_call, index) => {
        if (index <= failures) throw error();

        return verdict(true);
    };

describe('ConversationSourceService.resolve — сбои модели', () => {
    beforeEach(() => {
        spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('постоянная ошибка модели: пара не продолжение, повтора нет, тревоги нет', async () => {
        const log = spyOnServiceLog();
        const { service, calls, gateway, reportExhausted } =
            makeConversationService({
                rows: chainRows(2),
                settings: MODE_ON,
                handler: failingFirst(10, permanentError),
            });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(1);
        expect(reportExhausted).not.toHaveBeenCalled();
        expect(gateway.structuredCompletionWithUsage).toHaveBeenCalledTimes(1);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('запрос не удался (попытка 1)'),
        );
        expect(log.log).toHaveBeenCalledWith(
            `Разговор из нескольких записей (${DOMAIN}), проверка записей 1 и 2: проверка не удалась (сбой модели) — записи считаются отдельными разговорами`,
        );
    });

    it('временная ошибка — один повтор, повтор удался: разговор найден', async () => {
        const log = spyOnServiceLog();
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            handler: failingFirst(1, transientError),
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(calls).toHaveLength(2);
        expect(found?.completions).toHaveLength(1);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('попытка 1, повторим'),
        );
    });

    it('временная ошибка дважды — третьей попытки нет, пара не продолжение, тревоги нет', async () => {
        const { service, calls, reportExhausted } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            handler: failingFirst(10, transientError),
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(2);
        expect(reportExhausted).not.toHaveBeenCalled();
    });

    it('неразобранный ответ — один повтор, повтор разобрался', async () => {
        const log = spyOnServiceLog();
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            handler: (_call, index) =>
                index === 1 ? { ответ: 1 } : verdict(true),
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(calls).toHaveLength(2);
        // Платим за оба ответа, даже за неразобранный.
        expect(found?.completions).toHaveLength(2);
        expect(log.warn).toHaveBeenCalledWith(
            expect.stringContaining('ответ не разобрался (попытка 1)'),
        );
    });

    it('неразобранный ответ дважды — пара не продолжение и в кэш не кладётся', async () => {
        const redis = fakeRedis();
        const { service, calls } = makeConversationService({
            rows: chainRows(2),
            settings: MODE_ON,
            redis,
            handler: () => 'не объект',
        });

        await expect(service.resolve(DOMAIN, 2)).resolves.toBeNull();

        expect(calls).toHaveLength(2);
        expect(redis.store.size).toBe(0);
    });

    it('сорвавшаяся пара в кэш не кладётся, удавшаяся — кладётся', async () => {
        const redis = fakeRedis();
        const { service } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
            redis,
            handler: call => {
                if (pairOf(call).join('-') === '1-2') throw permanentError();

                return verdict(true);
            },
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['2', '3']);
        expect([...redis.store.keys()]).toEqual([
            conversationCheckCacheKey('same', 2, 3),
        ]);
    });

    it('сбой на одной паре не отменяет проверку пары с другой стороны якоря', async () => {
        const { service, calls } = makeConversationService({
            rows: chainRows(3),
            settings: MODE_ON,
            handler: call => {
                if (pairOf(call).join('-') === '1-2') throw permanentError();

                return verdict(true);
            },
        });

        const found = await service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['2', '3']);
        expect(calls).toHaveLength(2);
    });
});
