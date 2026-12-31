import type { SupplyTimelineEntry } from '../lib/supply-timeline-entry';
import {
    RpaTimelineSyncService,
    type RpaTimelineTarget,
} from '../services/rpa-timeline-comment/rpa-timeline-sync.service';
import { FakeRpaTimeline } from './rpa-timeline.fixture';

const CARD = 'https://gsr.bitrix24.ru/crm/deal/details/226943/';

const entry = (
    key: string,
    title: string,
    description = `состав ${key}`,
): SupplyTimelineEntry => ({ key, title, description });

const sale = [
    entry('disk', 'Документы поставки'),
    entry('main', 'Поставка'),
    entry('v9001', 'Поставка: Юрист'),
    entry('v9001-c1', 'Поставка: Юрист. Комплект: Гарант-Юрист'),
    entry('v9001-c2', 'Поставка: Юрист. Комплект: Гарант-Мастер'),
    entry('v9002', 'Поставка: Бухгалтер'),
];
const titlesOf = (entries: readonly SupplyTimelineEntry[]) =>
    entries.map(({ title }) => title);

/** Сбой, который лечится повтором (5xx), и отказ, который не лечится. */
const temporary = () =>
    Object.assign(new Error('Bitrix 503'), { response: { status: 503 } });
const refusal = () =>
    Object.assign(new Error('Request failed'), {
        response: {
            status: 400,
            data: { error: 'ACCESS_DENIED', error_description: 'Нет прав' },
        },
    });

const setup = ({ isPaged = false } = {}) => {
    const timeline = new FakeRpaTimeline();
    const service = new RpaTimelineSyncService();
    const bitrix = isPaged ? timeline.pagedBitrix() : timeline.bitrix();
    const sync = (
        entries: readonly SupplyTimelineEntry[],
        over: Partial<RpaTimelineTarget> = {},
    ) =>
        service.sync(
            bitrix,
            { typeId: 9, itemId: 77, cardUrl: CARD, isNew: false, ...over },
            entries,
        );
    return { timeline, sync };
};

/** Сколько запросов к порталу шло одновременно, считая с этого места. */
const watchLoad = (timeline: FakeRpaTimeline): { peak: number } => {
    const load = { running: 0, peak: 0 };
    const methods = [
        timeline.listAll,
        timeline.getCurrentUser,
        timeline.addComment,
        timeline.updateComment,
        timeline.deleteComment,
    ] as unknown as jest.Mock<Promise<unknown>, unknown[]>[];
    for (const method of methods) {
        const answer = method.getMockImplementation()!;
        method.mockImplementation(async (...args) => {
            load.running += 1;
            load.peak = Math.max(load.peak, load.running);
            await Promise.resolve();
            load.running -= 1;
            return answer(...args);
        });
    }
    return load;
};

describe('RpaTimelineSyncService: лента заявки держит нынешний состав', () => {
    it('новая заявка: человек читает записи сверху вниз в нужном порядке', async () => {
        const { timeline, sync } = setup();

        expect(await sync(sale, { isNew: true })).toBeNull();

        expect(timeline.titles()).toEqual(titlesOf(sale));
        // повтор внутри вызова выключен: потерянный ответ дал бы копию
        for (const [, options] of timeline.addComment.mock.calls) {
            expect(options).toEqual({ retries: 0 });
        }
    });

    it('состав тот же: ни одной записи в ленту', async () => {
        const { timeline, sync } = setup();
        await sync(sale, { isNew: true });
        timeline.writes.length = 0;

        expect(await sync(sale)).toBeNull();

        expect(timeline.writes).toEqual([]);
    });

    it('состав поменяли: правка на месте, новое сверху, лишнее убрано, сверху список изменений', async () => {
        const { timeline, sync } = setup();
        await sync(sale, { isNew: true });
        timeline.put('Комментарий сотрудника', { userId: 12 });
        timeline.writes.length = 0;

        const changed = [
            sale[0],
            { ...sale[1], description: 'другая сумма' },
            sale[2],
            sale[3],
            { ...sale[4], description: 'другое наполнение' },
            entry('v9003', 'Поставка: Кадровик'),
        ];
        expect(await sync(changed)).toBeNull();

        expect(timeline.writes).toEqual([
            'add Поставка: Кадровик',
            'add Заявка обновлена',
            'update Поставка',
            'update Поставка: Юрист. Комплект: Гарант-Мастер',
            'delete Поставка: Бухгалтер',
        ]);
        expect(timeline.titles()).toEqual([
            'Заявка обновлена',
            'Поставка: Кадровик',
            'Комментарий сотрудника',
            ...titlesOf(sale.slice(0, 5)),
        ]);
        expect(timeline.texts()[0]).toContain(
            '• [b]Убраны записи:[/b] Поставка: Бухгалтер',
        );
        // повторная отправка без изменений список изменений не повторяет
        timeline.writes.length = 0;
        await sync(changed);
        expect(timeline.writes).toEqual([]);
    });

    it('к порталу идёт один запрос за раз, во втором заходе тоже', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[2]], { isNew: true });
        const load = watchLoad(timeline);
        timeline.updateComment.mockRejectedValueOnce(temporary());

        expect(
            await sync([{ ...sale[1], description: 'другая сумма' }, sale[5]]),
        ).toBeNull();

        expect(timeline.listAll).toHaveBeenCalledTimes(2);
        expect(load.peak).toBe(1);
    });

    it('комментариев больше страницы: прежние записи находятся и за ней', async () => {
        const { timeline, sync } = setup({ isPaged: true });
        await sync([sale[1], sale[2]], { isNew: true });
        for (let index = 1; index <= 120; index += 1) {
            timeline.put(`Комментарий ${index}`, { userId: 12 });
        }
        timeline.writes.length = 0;

        expect(
            await sync([{ ...sale[1], description: 'другая сумма' }]),
        ).toBeNull();

        expect(timeline.writes).toEqual([
            'add Заявка обновлена',
            'update Поставка',
            'delete Поставка: Юрист',
        ]);
    });

    it('сбой посреди записи: второй заход дописывает недостающее без копий', async () => {
        const { timeline, sync } = setup();
        const add = timeline.addComment.getMockImplementation()!;
        let calls = 0;
        timeline.addComment.mockImplementation(async (request, options) => {
            calls += 1;
            const result = await add(request, options);
            // Битрикс записал, но ответ потерялся
            if (calls === 3) throw temporary();
            return result;
        });

        expect(await sync(sale, { isNew: true })).toBeNull();

        expect(timeline.titles()).toEqual(titlesOf(sale));
    });

    it('Битрикс лежит: причина в ответе, а следующая отправка всё доделает', async () => {
        const { timeline, sync } = setup();
        const add = timeline.addComment.getMockImplementation()!;
        timeline.addComment.mockRejectedValue(temporary());

        expect(await sync(sale, { isNew: true })).toBe(
            'Состав записан в ленту заявки не полностью: Bitrix 503. Отправьте заявку ещё раз',
        );

        timeline.addComment.mockImplementation(add);
        expect(await sync(sale)).toBeNull();
        expect(timeline.titles()).toEqual(titlesOf(sale));
    });

    it('правка не прошла: список изменений уже в ленте и второй раз не пишется', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[2]], { isNew: true });
        timeline.updateComment.mockRejectedValueOnce(temporary());

        expect(
            await sync([{ ...sale[1], description: 'другая сумма' }, sale[2]]),
        ).toBeNull();

        expect(timeline.titles()).toEqual([
            'Заявка обновлена',
            'Поставка',
            'Поставка: Юрист',
        ]);
        expect(timeline.texts()[1]).toContain('другая сумма');
    });

    it('правки не прошли совсем: об изменениях сказано, следующая отправка их доделает', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1]], { isNew: true });
        const changed = [{ ...sale[1], description: 'другая сумма' }];
        const update = timeline.updateComment.getMockImplementation()!;
        timeline.updateComment.mockRejectedValue(temporary());

        expect(await sync(changed)).toContain('не полностью');
        expect(timeline.titles()).toEqual(['Заявка обновлена', 'Поставка']);

        timeline.updateComment.mockImplementation(update);
        expect(await sync(changed)).toBeNull();
        expect(timeline.texts().at(-1)).toContain('другая сумма');
    });

    it('новая запись не встала: прежние остаются на месте', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[2]], { isNew: true });
        timeline.addComment.mockRejectedValue(temporary());

        expect(await sync([sale[1], sale[5]])).toContain('не полностью');

        expect(timeline.titles()).toEqual(['Поставка', 'Поставка: Юрист']);
        expect(timeline.deleteComment).not.toHaveBeenCalled();
    });

    it('запись не правится по правам: состав встаёт новой записью', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1]], { isNew: true });
        timeline.updateComment.mockRejectedValue(refusal());

        expect(
            await sync([{ ...sale[1], description: 'другая сумма' }]),
        ).toBeNull();

        expect(timeline.titles()).toEqual([
            'Поставка',
            'Заявка обновлена',
            'Поставка',
        ]);
        expect(timeline.texts()[0]).toContain('другая сумма');

        // непоправимая прежняя запись теперь копия: следующая отправка её убирает
        await sync([{ ...sale[1], description: 'другая сумма' }]);
        expect(timeline.titles()).toEqual(['Поставка', 'Заявка обновлена']);
    });

    it('запись не удаляется: остальные убраны, список изменений на месте, менеджеру сказано', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[2], sale[5]], { isNew: true });
        timeline.deleteComment.mockRejectedValueOnce(refusal());
        timeline.writes.length = 0;

        expect(await sync([sale[1]])).toBe(
            'В ленте заявки остались прежние записи о составе: ACCESS_DENIED: Нет прав',
        );

        expect(timeline.writes).toEqual([
            'add Заявка обновлена',
            expect.stringContaining('delete Поставка: '),
        ]);
    });

    it('ответ на удаление потерялся: второй заход видит, что записи нет, и менеджера не тревожит', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[5]], { isNew: true });
        const remove = timeline.deleteComment.getMockImplementation()!;
        timeline.deleteComment.mockImplementationOnce(async id => {
            await remove(id);
            throw temporary();
        });

        expect(await sync([sale[1]])).toBeNull();

        expect(timeline.titles()).toEqual(['Заявка обновлена', 'Поставка']);
        // повтор внутри вызова выключен: он получил бы отказ «записи нет»
        expect(timeline.deleteComment.mock.calls).toEqual([
            [expect.any(Number), { retries: 0 }],
        ]);
    });

    it('первое чтение отказало, со второго захода лента прочиталась: копий нет', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[2]], { isNew: true });
        timeline.listAll.mockRejectedValueOnce(temporary());
        timeline.addComment.mockRejectedValueOnce(temporary());

        expect(
            await sync([{ ...sale[1], description: 'другая сумма' }, sale[2]]),
        ).toBeNull();

        expect(timeline.titles()).toEqual(['Поставка', 'Поставка: Юрист']);
        expect(timeline.texts()[0]).toContain('другая сумма');
    });

    it('лента не прочиталась: состав всё равно записан, менеджеру сказано о прежних записях', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1]], { isNew: true });
        timeline.listAll.mockRejectedValue(refusal());

        expect(await sync([{ ...sale[1], description: 'другая сумма' }])).toBe(
            'Прежние записи о составе остались в ленте заявки рядом с новыми: ACCESS_DENIED: Нет прав',
        );

        expect(timeline.titles()).toEqual(['Поставка', 'Поставка']);
        expect(timeline.texts()[0]).toContain('другая сумма');
    });

    it('пользователь подключения неизвестен: чужое и своё не различить, прежние записи не трогаются', async () => {
        for (const answer of [
            () => Promise.reject(refusal()),
            () => Promise.resolve({ result: { ID: '' } }),
        ]) {
            const { timeline, sync } = setup();
            await sync([sale[1]], { isNew: true });
            timeline.getCurrentUser.mockImplementation(answer);

            expect(
                await sync([{ ...sale[1], description: 'другая сумма' }]),
            ).toContain('Прежние записи о составе остались');

            expect(timeline.titles()).toEqual(['Поставка', 'Поставка']);
            expect(timeline.updateComment).not.toHaveBeenCalled();
            expect(timeline.deleteComment).not.toHaveBeenCalled();
        }
    });

    it('сотрудник вставил нашу запись в свой комментарий: его текст цел', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1], sale[2]], { isNew: true });
        const quote = `${timeline.texts()[1]}\nПроверьте, пожалуйста, регион`;
        timeline.put(quote, { userId: 12 });

        await sync([{ ...sale[1], description: 'другая сумма' }]);

        expect(timeline.texts()).toContain(quote);
        expect(timeline.titles()).toEqual([
            'Заявка обновлена',
            'Поставка: Юрист',
            'Поставка',
        ]);
    });

    it('служебные записи ленты за комментарии не принимаются', async () => {
        const { timeline, sync } = setup();
        await sync([sale[1]], { isNew: true });
        const [text] = timeline.texts();
        timeline.put(text, { action: 'stage_change' });
        timeline.writes.length = 0;

        await sync([sale[1]]);

        expect(timeline.writes).toEqual([]);
    });
});
