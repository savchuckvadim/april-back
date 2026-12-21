import { Logger } from '@nestjs/common';
import {
    KpiListRowLock,
    type KpiListRowLease,
    type KpiListRowRef,
} from '../../kpi-list-flow/services/kpi-list-row-lock.service';
import { FakeLockRedis } from '../../kpi-list-flow/__tests__/kpi-list-row-lock.fixture';
import {
    KPI_ROW_BINDER_LOCK_WAIT_MS,
    SideFlowKpiRowBinderService,
} from '../side-flow-kpi-row-binder.service';
import type { FlowBitrix } from '../side-flow.types';

/**
 * Дописка ссылки смарта под замком строки (общим с «Изменить признаки»):
 * занятую строку ждём долго (ссылку терять нельзя), замок проверяется
 * перед записью, ключ — тот же, что у правки признаков (домен в одной форме).
 */
const ROW = { iblockId: 21, elementId: 900, crmFieldId: 'PROPERTY_77' };

/** Замок без ожидания: занятая строка — сразу отказ (тест не ждёт минуты). */
class NoWaitLock extends KpiListRowLock {
    override acquire(
        domain: string,
        rows: readonly KpiListRowRef[],
    ): Promise<KpiListRowLease | null> {
        return super.acquire(domain, rows, 0);
    }
}

const makeBitrix = (domain = 'd.bitrix24.ru') => {
    const update = jest.fn().mockResolvedValue(true);
    const bitrix = {
        api: { domain },
        listItem: {
            get: jest.fn().mockResolvedValue({
                result: [{ ID: '900', NAME: 'Звонок', PROPERTY_77: {} }],
            }),
            update,
        },
    } as unknown as FlowBitrix;
    return { bitrix, update };
};

describe('SideFlowKpiRowBinderService под замком строки', () => {
    let error: jest.SpyInstance;
    beforeEach(() => {
        error = jest
            .spyOn(Logger.prototype, 'error')
            .mockImplementation(() => undefined);
    });
    afterEach(() => error.mockRestore());

    it('строка свободна — читает и пишет под замком, замок снят', async () => {
        const redis = new FakeLockRedis();
        const { bitrix, update } = makeBitrix();

        await new SideFlowKpiRowBinderService(
            new KpiListRowLock(redis.asService()),
        ).append(bitrix, [ROW], 1060, 15);

        expect(update).toHaveBeenCalledTimes(1);
        expect(redis.store.size).toBe(0);
    });

    it('ждёт занятую строку долго; не дождался — ссылку не пишет, ошибка в журнал', async () => {
        const lock = new KpiListRowLock(new FakeLockRedis().asService());
        const acquire = jest.spyOn(lock, 'acquire').mockResolvedValue(null);
        const { bitrix, update } = makeBitrix();

        await new SideFlowKpiRowBinderService(lock).append(
            bitrix,
            [ROW],
            1060,
            15,
        );

        expect(acquire).toHaveBeenCalledWith(
            'd.bitrix24.ru',
            [ROW],
            KPI_ROW_BINDER_LOCK_WAIT_MS,
        );
        expect(update).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith(
            expect.stringContaining('окончательно не записана'),
        );
    });

    it('замок потерян до записи — устаревшую копию не пишет', async () => {
        const lock = new KpiListRowLock(new FakeLockRedis().asService());
        jest.spyOn(lock, 'acquire').mockResolvedValue({
            isHeld: () => Promise.resolve(false),
            release: () => Promise.resolve(),
        });
        const { bitrix, update } = makeBitrix();

        await new SideFlowKpiRowBinderService(lock).append(
            bitrix,
            [ROW],
            1060,
            15,
        );

        expect(update).not.toHaveBeenCalled();
        expect(error).toHaveBeenCalledWith(expect.stringContaining('потерян'));
    });

    it('мигнул Redis, пока ждали Битрикс, — ссылку всё равно пишем', async () => {
        const redis = new FakeLockRedis();
        const update = jest.fn().mockResolvedValue(true);
        const bitrix = {
            api: { domain: 'd.bitrix24.ru' },
            listItem: {
                get: jest.fn(() => {
                    redis.down = true;
                    return Promise.resolve({
                        result: [
                            { ID: '900', NAME: 'Звонок', PROPERTY_77: {} },
                        ],
                    });
                }),
                update,
            },
        } as unknown as FlowBitrix;

        await new SideFlowKpiRowBinderService(
            new KpiListRowLock(redis.asService()),
        ).append(bitrix, [ROW], 1060, 15);

        expect(update).toHaveBeenCalledTimes(1);
        expect(error).not.toHaveBeenCalled();
    });

    it('ключ общий с правкой признаков: домен другого регистра — та же строка занята', async () => {
        const redis = new FakeLockRedis();
        const editLease = await new KpiListRowLock(redis.asService()).acquire(
            ' D.Bitrix24.ru',
            [ROW],
        );
        const lock = new NoWaitLock(redis.asService());
        const { bitrix, update } = makeBitrix('d.bitrix24.ru');

        await new SideFlowKpiRowBinderService(lock).append(
            bitrix,
            [ROW],
            1060,
            15,
        );

        expect(update).not.toHaveBeenCalled();
        await editLease?.release();
    });
});
