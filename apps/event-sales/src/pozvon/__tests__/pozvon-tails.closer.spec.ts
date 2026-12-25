import { Logger } from '@nestjs/common';
import { PozvonTails } from '../lib/pozvon-tails';
import { PozvonTailsCloser } from '../services/pozvon-tails.closer';
import { FakeBitrixOptions, fakeBitrix } from './fixtures/fake-bitrix';
import { fakePortal, PRES_SMART, ZPR_SMART } from './fixtures/fake-portal';

/**
 * Закрытие хвостов: порядок, стадии и — главное — проверка чтением. Ответу
 * пакета верить нельзя: при ошибке базы в одной команде Битрикс откатывает
 * весь пакет и отвечает успехом (17.12.2026), и хвосты «закрылись» бы
 * только на словах.
 */
const TAILS: PozvonTails = {
    deals: [
        { dealId: 20, categoryId: '103', responsibleId: 5 },
        { dealId: 21, categoryId: '101', responsibleId: 5 },
    ],
    tasks: [{ taskId: 300, responsibleId: 5 }],
    elements: [
        { smart: 'pres', itemId: 5, responsibleId: 187 },
        { smart: 'zpr', itemId: 6, responsibleId: 187 },
    ],
};

const DATA: FakeBitrixOptions = {
    deals: [
        { ID: 20, STAGE_ID: 'C103:PLAN', UF_CRM_CALL_NEXT_DATE: '2026-12-25' },
        { ID: 21, STAGE_ID: 'C101:PLAN' },
    ],
    tasks: [{ ID: 300, STATUS: '2' }],
    items: [
        { id: 5, entityTypeId: 1074, stageId: 'DT1074_39:PLAN' },
        { id: 6, entityTypeId: 1070, stageId: 'DT1070_37:PLAN' },
    ],
};

const make = (
    over: FakeBitrixOptions = {},
    smarts = [PRES_SMART, ZPR_SMART],
) => {
    const fake = fakeBitrix({ ...DATA, ...over });
    return {
        fake,
        closer: new PozvonTailsCloser(fake.bitrix, fakePortal(), 'gsr', smarts),
    };
};
const tailsOf = (tails: PozvonTails = TAILS) =>
    new Map([['company:77', tails]]);

describe('PozvonTailsCloser', () => {
    let errors: string[];

    beforeEach(() => {
        errors = [];
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        jest.spyOn(Logger.prototype, 'error').mockImplementation(
            (message: unknown) => {
                errors.push(String(message));
            },
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('закрывает всё: задачу, спутники в стадию своей воронки, элементы смартов', async () => {
        const { fake, closer } = make();
        const closed = await closer.close(tailsOf());
        expect(closed.get('company:77')).toEqual(TAILS);
        expect(fake.task(300)?.STATUS).toBe('5');
        expect(fake.deal(20)?.STAGE_ID).toBe('C103:APOLOGY');
        expect(fake.deal(21)?.STAGE_ID).toBe('C101:APOLOGY');
        expect(fake.item(5)?.stageId).toBe('DT1074_39:NORESULT');
        expect(fake.item(6)?.stageId).toBe('DT1070_37:FAIL');
        expect(errors).toEqual([]);
    });

    it('даты планов закрытой сделки стираются — следующего шага у неё нет', async () => {
        const { fake, closer } = make();
        await closer.close(tailsOf());
        expect(fake.deal(20)?.UF_CRM_CALL_NEXT_DATE).toBe('');
    });

    it('задачи — раньше сделок: финал сделки сам закрывает её дела', async () => {
        const { fake, closer } = make();
        await closer.close(tailsOf());
        const order = fake.writes.map(write => write.entity);
        expect(order.indexOf('task')).toBeLessThan(order.indexOf('deal'));
        expect(order.indexOf('deal')).toBeLessThan(order.indexOf('item'));
    });

    it('пакет откатился с ответом «успех» — пойман чтением, дописано по одной', async () => {
        const { fake, closer } = make({ rollbackIf: () => true });
        const closed = await closer.close(tailsOf());
        expect(closed.get('company:77')).toEqual(TAILS);
        expect(fake.writes.every(write => write.via === 'single')).toBe(true);
        expect(fake.deal(20)?.STAGE_ID).toBe('C103:APOLOGY');
        expect(errors).toEqual([]);
    });

    it('задача с контролем встала в «Ждёт контроля» — принимаем за постановщика', async () => {
        const { fake, closer } = make({
            tasks: [{ ID: 300, STATUS: '2', CONTROL: 'Y' }],
        });
        await closer.close(tailsOf());
        expect(fake.task(300)?.STATUS).toBe('5');
        expect(fake.writes).toContainEqual(
            expect.objectContaining({ entity: 'task', kind: 'approve' }),
        );
    });

    it('не закрылось и по одной — в итоге его нет, тревога называет, что именно', async () => {
        const { closer } = make({
            rollbackIf: command => command.entity === 'deal',
            failSingleIf: command =>
                command.entity === 'deal' && command.id === 20,
        });
        const closed = await closer.close(tailsOf());
        expect(closed.get('company:77')?.deals.map(d => d.dealId)).toEqual([
            21,
        ]);
        expect(errors).toHaveLength(1);
        expect(errors[0]).toContain('сделка 20');
        expect(errors[0]).not.toContain('сделка 21');
    });

    it('стадии закрытия у смарта нет — элемент остаётся, тревога', async () => {
        const { fake, closer } = make({}, [
            { ...PRES_SMART, closeStageId: undefined },
            ZPR_SMART,
        ]);
        await closer.close(tailsOf());
        expect(fake.item(5)?.stageId).toBe('DT1074_39:PLAN');
        expect(errors[0]).toContain('карточка «Презентации» #5');
    });

    it('состояния не читаются — верим ответу пакета, закрытую задачу второй раз не завершаем', async () => {
        const { fake, closer } = make({ failReads: true });
        const closed = await closer.close(tailsOf());
        expect(closed.get('company:77')?.tasks).toEqual(TAILS.tasks);
        expect(
            fake.writes.filter(write => write.entity === 'task'),
        ).toHaveLength(1);
    });
    it('не дошёл пакет и не читаются состояния — задачи закрытыми не считаем', async () => {
        const { fake, closer } = make({ failReads: true });
        jest.spyOn(
            fake.bitrix.api,
            'callBatchWithConcurrency',
        ).mockRejectedValue(new Error('timeout'));
        const closed = await closer.close(tailsOf());
        expect(closed.get('company:77')?.tasks).toEqual([]);
        expect(errors[0]).toContain('задача 300');
    });

    it('закрывать нечего — ни одного запроса', async () => {
        const { fake, closer } = make();
        const nothing: PozvonTails = { deals: [], tasks: [], elements: [] };
        await closer.close(tailsOf(nothing));
        expect(fake.counters).toEqual({
            batchCalls: 0,
            singleWrites: 0,
            reads: 0,
        });
    });
});
