import { Logger } from '@nestjs/common';
import type { BitrixBaseApi } from 'src/modules/bitrix/core';
import type { IBxRpaTimelineRecord } from '../interface/bx-rpa-timeline.interface';
import { BxRpaTimelineService } from '../services/bx-rpa-timeline.service';

/** Лента элемента RPA: имена методов REST и постраничное чтение. */
const record = (id: number): IBxRpaTimelineRecord => ({
    id,
    typeId: 9,
    itemId: 77,
    createdTime: '2026-12-31T18:00:00+03:00',
    userId: 187,
    title: null,
    description: `запись ${id}`,
    action: 'comment',
    isFixed: false,
});

const harness = (total = 0) => {
    const timeline = Array.from({ length: total }, (_, index) =>
        record(total - index),
    );
    const callType = jest.fn(
        (
            _namespace: string,
            _entity: string,
            method: string,
            data: { start?: number },
        ) =>
            Promise.resolve(
                method === 'listForItem'
                    ? {
                          result: {
                              timeline: timeline.slice(
                                  data.start ?? 0,
                                  (data.start ?? 0) + 50,
                              ),
                          },
                      }
                    : { result: {} },
            ),
    );
    const service = new BxRpaTimelineService().clone({
        callType,
    } as unknown as BitrixBaseApi);
    return { service, callType };
};

describe('BxRpaTimelineService', () => {
    it('лента длиннее страницы читается до конца', async () => {
        const { service, callType } = harness(120);

        const records = await service.listAll(9, 77);

        expect(records.map(item => item.id)).toEqual(
            Array.from({ length: 120 }, (_, index) => 120 - index),
        );
        expect(callType.mock.calls.map(([, , , data]) => data)).toEqual([
            { typeId: 9, itemId: 77, start: 0 },
            { typeId: 9, itemId: 77, start: 50 },
            { typeId: 9, itemId: 77, start: 100 },
        ]);
    });

    it('лента сдвинулась между страницами: запись с границы приходит один раз', async () => {
        const { service, callType } = harness(60);
        const page = callType.getMockImplementation()!;
        // пока читали первую страницу, сверху появилась новая запись
        callType.mockImplementation((namespace, entity, method, data) =>
            page(namespace, entity, method, {
                start: data.start ? data.start - 1 : 0,
            }),
        );

        const ids = (await service.listAll(9, 77)).map(item => item.id);

        expect(ids).toEqual(
            Array.from({ length: 60 }, (_, index) => 60 - index),
        );
    });

    it('лента длиннее предела: приходят новейшие записи, в журнале предупреждение', async () => {
        const warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
        const { service, callType } = harness(1020);

        const records = await service.listAll(9, 77);

        expect(records).toHaveLength(1000);
        expect([records[0].id, records[999].id]).toEqual([1020, 21]);
        expect(callType).toHaveBeenCalledTimes(20);
        expect(warn.mock.calls).toEqual([
            [expect.stringContaining('9:77 прочитана не до конца')],
        ]);
        warn.mockRestore();
    });

    it('короткая и пустая лента читаются одним запросом', async () => {
        for (const total of [0, 3]) {
            const { service, callType } = harness(total);
            expect(await service.listAll(9, 77)).toHaveLength(total);
            expect(callType).toHaveBeenCalledTimes(1);
        }
    });

    it('комментарии: методы REST и параметры', async () => {
        const { service, callType } = harness();
        const fields = { description: '[b]Поставка[/b]' };

        await service.addComment({ typeId: 9, itemId: 77, fields });
        await service.addComment(
            { typeId: 9, itemId: 77, fields },
            { retries: 0 },
        );
        await service.updateComment(501, 'новый текст');
        await service.deleteComment(502);
        await service.deleteComment(503, { retries: 0 });

        expect(callType.mock.calls).toEqual([
            ['rpa', 'comment', 'add', { typeId: 9, itemId: 77, fields }],
            [
                'rpa',
                'comment',
                'add',
                { typeId: 9, itemId: 77, fields },
                { retries: 0 },
            ],
            [
                'rpa',
                'comment',
                'update',
                { id: 501, fields: { description: 'новый текст' } },
            ],
            ['rpa', 'comment', 'delete', { id: 502 }],
            ['rpa', 'comment', 'delete', { id: 503 }, { retries: 0 }],
        ]);
    });
});
