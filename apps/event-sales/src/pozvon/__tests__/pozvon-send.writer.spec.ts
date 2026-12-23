import { Logger } from '@nestjs/common';
import {
    PozvonSendInput,
    PozvonSendWriter,
} from '../services/pozvon-send.writer';
import { fakeBitrix, fakePortal } from './fixtures/fake-bitrix';

/**
 * Отправка в прозвон. Главное: НЕ создаётся ни задачи, ни сделки ХО, ни
 * строк KPI (звонит робот), у клиента остаётся одна основная, а запись идёт
 * пакетами на всех клиентов сразу — и откат пакета ловится чтением.
 */

const POZVON = { categoryId: '97', stageId: 'C97:UC_YJOC8K' };
const BOT = 643;
const NOW = '2026-12-23T10:00:00+03:00';

const deal = (dealId: number, stageId = 'C97:COLD') => ({
    dealId,
    stageId,
    responsibleId: 100,
});

const input = (over?: Partial<PozvonSendInput>): PozvonSendInput => ({
    key: 'company:77',
    companyId: 77,
    baseDeal: deal(224707),
    extraDeals: [],
    ...over,
});

const base = {
    ID: 224707,
    STAGE_ID: 'C97:COLD',
    COMPANY_ID: '77',
    ASSIGNED_BY_ID: '100',
};

const send = (
    fake: ReturnType<typeof fakeBitrix>,
    items: PozvonSendInput[],
    bot = BOT,
    portal = fakePortal(),
) =>
    new PozvonSendWriter(fake.bitrix, portal, 'gsr.bitrix24.ru').send(
        items,
        POZVON,
        bot,
        NOW,
    );

describe('PozvonSendWriter', () => {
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

    it('ведёт основную в стадию прозвона на бота и пишет след', async () => {
        const fake = fakeBitrix({ deals: [base], companies: [{ ID: 77 }] });
        const [outcome] = await send(fake, [input()]);
        expect(fake.deal(224707)).toMatchObject({
            STAGE_ID: POZVON.stageId,
            ASSIGNED_BY_ID: '643',
            UF_CRM_POZVON_AT: NOW,
            UF_CRM_POZVON_N: 1,
        });
        expect(outcome.dealId).toBe(224707);
    });

    it('НЕ создаёт ни задачи, ни сделки ХО, ни строк KPI — только сделка и компания', async () => {
        const fake = fakeBitrix({ deals: [base], companies: [{ ID: 77 }] });
        await send(fake, [input()]);
        expect(fake.writes.filter(write => write.kind === 'set')).toEqual([]);
        expect(
            new Set(fake.writes.map(write => `${write.entity}:${write.id}`)),
        ).toEqual(new Set(['deal:224707', 'company:77']));
    });

    it('счётчик следа растёт от значения в сделке', async () => {
        const fake = fakeBitrix({
            deals: [{ ...base, UF_CRM_POZVON_N: '4' }],
            companies: [{ ID: 77 }],
        });
        await send(fake, [input()]);
        expect(fake.deal(224707)?.UF_CRM_POZVON_N).toBe(5);
    });

    it('лишние основные закрывает в «Дубль», оставляя одну', async () => {
        const fake = fakeBitrix({
            deals: [
                base,
                { ID: 10, STAGE_ID: 'C97:COLD' },
                { ID: 11, STAGE_ID: 'C97:WARM' },
            ],
            companies: [{ ID: 77 }],
        });
        const [outcome] = await send(fake, [
            input({ extraDeals: [deal(10), deal(11)] }),
        ]);
        expect([10, 11].map(id => fake.deal(id)?.STAGE_ID)).toEqual([
            'C97:DUPLICATE',
            'C97:DUPLICATE',
        ]);
        expect(outcome.closed).toEqual([10, 11]);
        expect(outcome.note).toContain('Дубль');
    });

    it('«Дубля» нет на портале — закрывает в «Не состоялась»', async () => {
        const fake = fakeBitrix({
            deals: [base, { ID: 10, STAGE_ID: 'C97:COLD' }],
            companies: [{ ID: 77 }],
        });
        await send(
            fake,
            [input({ extraDeals: [deal(10)] })],
            BOT,
            fakePortal({
                stages: [{ code: 'sales_double', bitrixId: 'APOLOGY' }],
            }),
        );
        expect(fake.deal(10)?.STAGE_ID).toBe('C97:APOLOGY');
    });

    it('открытой основной нет — создаёт новую сразу в прозвоне, без названия', async () => {
        const fake = fakeBitrix({ companies: [{ ID: 77 }], nextDealId: 777 });
        const [outcome] = await send(fake, [input({ baseDeal: null })]);
        expect(outcome.dealId).toBe(777);
        expect(fake.deal(777)).toMatchObject({
            CATEGORY_ID: '97',
            STAGE_ID: POZVON.stageId,
            COMPANY_ID: '77',
            ASSIGNED_BY_ID: '643',
        });
        expect(fake.deal(777)?.TITLE).toBeUndefined();
        expect(outcome.note).toContain('создана новая');
    });

    it('компанию переводит на бота и пишет ей след', async () => {
        const fake = fakeBitrix({
            deals: [base],
            companies: [{ ID: 77, ASSIGNED_BY_ID: '100' }],
        });
        await send(fake, [input()]);
        expect(fake.company(77)).toMatchObject({
            ASSIGNED_BY_ID: '643',
            UF_CRM_POZVON_AT: NOW,
            UF_CRM_POZVON_N: 1,
        });
    });

    it('сделка не записалась ни пакетом, ни по одной — компанию не трогаем, тревога', async () => {
        const fake = fakeBitrix({
            deals: [base],
            companies: [{ ID: 77, ASSIGNED_BY_ID: '100' }],
            rollbackIf: command => command.id === 224707,
            failSingleIf: command => command.id === 224707,
        });
        const [outcome] = await send(fake, [input()]);
        expect(outcome.dealId).toBe(0);
        expect(outcome.note).toContain('не удалась');
        expect(fake.company(77)?.ASSIGNED_BY_ID).toBe('100');
        expect(errors.join(' ')).toContain('company:77');
    });

    it('пакет откатился — пойман чтением, клиент всё равно отправлен', async () => {
        const fake = fakeBitrix({
            deals: [base],
            companies: [{ ID: 77 }],
            rollbackIf: command => command.entity === 'deal',
        });
        const [outcome] = await send(fake, [input()]);
        expect(outcome.dealId).toBe(224707);
        expect(fake.deal(224707)?.STAGE_ID).toBe(POZVON.stageId);
    });

    it('сто клиентов — пакетами, а не сотнями одиночных запросов', async () => {
        const ids = Array.from({ length: 100 }, (_, i) => i + 1);
        const fake = fakeBitrix({
            deals: ids.map(id => ({
                ID: 1000 + id,
                STAGE_ID: 'C97:COLD',
                COMPANY_ID: String(id),
            })),
            companies: ids.map(id => ({ ID: id })),
        });
        const outcomes = await send(
            fake,
            ids.map(id =>
                input({
                    key: `company:${id}`,
                    companyId: id,
                    baseDeal: deal(1000 + id),
                }),
            ),
        );
        expect(outcomes.every(outcome => outcome.dealId > 0)).toBe(true);
        expect(fake.counters.singleWrites).toBe(0);
        // сделки — 2 пакета, компании — 2 пакета (по 50 команд)
        expect(fake.counters.batchCalls).toBe(4);
    });

    it('бот не задан — ответственного не меняем, стадию двигаем', async () => {
        const fake = fakeBitrix({ deals: [base], companies: [{ ID: 77 }] });
        await send(fake, [input()], 0);
        expect(fake.deal(224707)?.ASSIGNED_BY_ID).toBe('100');
        expect(fake.deal(224707)?.STAGE_ID).toBe(POZVON.stageId);
    });

    it('поля следа не установлены — пишем только стадию и бота', async () => {
        const fake = fakeBitrix({ deals: [base], companies: [{ ID: 77 }] });
        await send(fake, [input()], BOT, fakePortal({ fields: {} }));
        const write = fake.writes.find(entry => entry.entity === 'deal');
        expect(write?.fields).toEqual({
            CATEGORY_ID: '97',
            STAGE_ID: POZVON.stageId,
            ASSIGNED_BY_ID: '643',
        });
    });

    it('клиент без компании и без основной — пропуск, ничего не создаём', async () => {
        const fake = fakeBitrix();
        const [outcome] = await send(fake, [
            input({ companyId: 0, baseDeal: null }),
        ]);
        expect(fake.writes).toEqual([]);
        expect(outcome.dealId).toBe(0);
    });
});
