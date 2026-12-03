import type { TranscriptionConversationCandidate } from '@lib/call-lib';
import { alwaysYes } from './conversation-model.fixture';
import {
    dealDealContact,
    replaceManagerQuery,
    resolvedAs,
} from './conversation-shadow.fixture';
import {
    DOMAIN,
    makeConversationService,
    otherEntityMode,
    spyOnServiceLog,
} from './conversation-source.fixture';

/**
 * Теневая проверка не задерживает разбор: resolve возвращает применяемый
 * результат сразу, тень идёт сама и её сбой — строка warn, а не отказ
 * обещания. Таймеров нет: зависание и сбой тени задаются обещаниями.
 */

const ids = (rows: { id: string }[] | undefined) => rows?.map(row => row.id);

/** Обещание, которое тест отклоняет сам, когда нужно. */
function rejectable<T>() {
    let reject: (error: Error) => void = () => undefined;
    const promise = new Promise<T>((_resolve, rejectWith) => {
        reject = rejectWith;
    });

    return { promise, reject: (error: Error) => reject(error) };
}

describe('теневой режим: resolve не ждёт тень', () => {
    let log: ReturnType<typeof spyOnServiceLog>;
    beforeEach(() => {
        log = spyOnServiceLog();
    });
    afterEach(() => jest.restoreAllMocks());

    it('тень, которая никогда не завершается, не задерживает resolve: результат сразу и как при off', async () => {
        const fixture = makeConversationService({
            rows: dealDealContact(),
            settings: otherEntityMode('shadow'),
        });
        replaceManagerQuery(
            fixture,
            () =>
                new Promise<TranscriptionConversationCandidate[]>(
                    () => undefined,
                ),
        );

        const found = await fixture.service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(JSON.stringify(found)).toBe(
            await resolvedAs('off', dealDealContact(), 2, alwaysYes),
        );
        // Модель спрошена только по своей паре: тень висит на запросе соседей.
        expect(fixture.calls).toHaveLength(1);
    });

    it('сбой тени после того, как результат отдан, — одна строка warn, обещание тени не отклонено', async () => {
        const fixture = makeConversationService({
            rows: dealDealContact(),
            settings: otherEntityMode('shadow'),
        });
        const query = rejectable<TranscriptionConversationCandidate[]>();
        replaceManagerQuery(fixture, () => query.promise);

        const found = await fixture.service.resolve(DOMAIN, 2);

        expect(ids(found?.rows)).toEqual(['1', '2']);
        expect(log.warn).not.toHaveBeenCalled();

        query.reject(new Error('база недоступна'));

        await expect(fixture.service.shadowsSettled()).resolves.toBeUndefined();
        expect(log.warn.mock.calls.map(([line]) => String(line))).toEqual([
            `Разговор из нескольких записей (${DOMAIN}), запись 2: теневая проверка не удалась, на разбор это не влияет: база недоступна`,
        ]);
    });

    it('режим off — тень не запускается, ждать нечего', async () => {
        const fixture = makeConversationService({
            rows: dealDealContact(),
            settings: otherEntityMode('off'),
        });

        await fixture.service.resolve(DOMAIN, 2);

        await expect(fixture.service.shadowsSettled()).resolves.toBeUndefined();
        expect(
            fixture.findConversationCandidates.mock.calls.map(
                ([, query]) => query.entity,
            ),
        ).toEqual([{ type: 'deal', id: '9001' }]);
    });
});
