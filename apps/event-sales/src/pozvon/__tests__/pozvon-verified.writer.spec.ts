import { Logger } from '@nestjs/common';
import { PozvonDealCreator } from '../services/pozvon-deal.creator';
import { PozvonVerifiedWriter } from '../services/pozvon-verified.writer';
import { fakeBitrix } from './fixtures/fake-bitrix';

/**
 * Пакетная запись с проверкой чтением. Главное: пакет, который Битрикс
 * откатил целиком, ответив успехом (17.12.2026), не считается записанным —
 * его ловит чтение, и сделки дописываются по одной.
 */

const deals = (n: number, stage = 'C97:UC_YJOC8K') =>
    Array.from({ length: n }, (_, i) => ({ ID: i + 1, STAGE_ID: stage }));

describe('PozvonVerifiedWriter', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation(() => undefined);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('сто сделок — два пакета и две проверки, без одиночных вызовов', async () => {
        const fake = fakeBitrix({ deals: deals(100) });
        const result = await new PozvonVerifiedWriter(fake.bitrix, 'd').update(
            'deal',
            deals(100).map(row => ({
                id: row.ID,
                fields: { STAGE_ID: 'C97:UC_8144OL' },
            })),
            { verify: ['STAGE_ID'], label: 'тест' },
        );
        expect(result.ok).toHaveLength(100);
        expect(fake.counters.singleWrites).toBe(0);
        expect(fake.counters.reads).toBe(2);
        expect(fake.writes.every(write => write.via === 'batch')).toBe(true);
    });

    it('откатившийся пакет ловится чтением и дописывается по одной', async () => {
        const fake = fakeBitrix({
            deals: deals(3),
            rollbackIf: command => command.id === 2,
        });
        const result = await new PozvonVerifiedWriter(fake.bitrix, 'd').update(
            'deal',
            deals(3).map(row => ({
                id: row.ID,
                fields: { STAGE_ID: 'C97:UC_8144OL' },
            })),
            { verify: ['STAGE_ID'], label: 'тест' },
        );
        expect(result.ok.sort()).toEqual([1, 2, 3]);
        expect(fake.counters.singleWrites).toBe(3);
        expect([1, 2, 3].map(id => fake.deal(id)?.STAGE_ID)).toEqual([
            'C97:UC_8144OL',
            'C97:UC_8144OL',
            'C97:UC_8144OL',
        ]);
    });

    it('не записалось и по одной — в failed', async () => {
        const fake = fakeBitrix({
            deals: deals(2),
            rollbackIf: command => command.id === 2,
            failSingleIf: command => command.id === 2,
        });
        const result = await new PozvonVerifiedWriter(fake.bitrix, 'd').update(
            'deal',
            deals(2).map(row => ({ id: row.ID, fields: { STAGE_ID: 'X' } })),
            { verify: ['STAGE_ID'], label: 'тест' },
        );
        expect(result.ok).toEqual([1]);
        expect(result.failed).toEqual([2]);
    });

    it('чтение не удалось — повторяет всё по одной: запись идемпотентна', async () => {
        const fake = fakeBitrix({ deals: deals(2), failReads: true });
        const result = await new PozvonVerifiedWriter(fake.bitrix, 'd').update(
            'deal',
            deals(2).map(row => ({ id: row.ID, fields: { STAGE_ID: 'X' } })),
            { verify: ['STAGE_ID'], label: 'тест' },
        );
        expect(result.ok.sort()).toEqual([1, 2]);
        expect(fake.counters.singleWrites).toBe(2);
    });

    it('пустое значение метки совпадает с пустым в Битриксе', async () => {
        const fake = fakeBitrix({
            companies: [{ ID: 7, UF_CRM_Q: '2026-12-23T10:00:00+03:00' }],
        });
        const result = await new PozvonVerifiedWriter(fake.bitrix, 'd').update(
            'company',
            [{ id: 7, fields: { UF_CRM_Q: '' } }],
            { verify: ['UF_CRM_Q'], label: 'тест' },
        );
        expect(result.ok).toEqual([7]);
        expect(fake.counters.singleWrites).toBe(0);
    });

    it('создание: откаченный пакет выдал id, но сделки нет — создаём по одной, без дублей', async () => {
        const fake = fakeBitrix({
            rollbackIf: command => command.kind === 'set',
        });
        const created = await new PozvonDealCreator(
            fake.bitrix,
            'd',
        ).createDeals(
            [
                {
                    key: 'company:7',
                    fields: { COMPANY_ID: '7', STAGE_ID: 'C97:UC_YJOC8K' },
                },
            ],
            'тест',
        );
        const id = created.get('company:7') ?? 0;
        expect(id).toBeGreaterThan(0);
        expect(fake.deal(id)?.COMPANY_ID).toBe('7');
        expect(fake.writes.filter(write => write.kind === 'set')).toHaveLength(
            1,
        );
    });

    it('создание: чтение не удалось — выданному id верим и НЕ создаём второй раз', async () => {
        const fake = fakeBitrix({ failReads: true });
        const created = await new PozvonDealCreator(
            fake.bitrix,
            'd',
        ).createDeals(
            [{ key: 'company:7', fields: { COMPANY_ID: '7' } }],
            'тест',
        );
        expect(created.get('company:7')).toBeGreaterThan(0);
        expect(fake.writes.filter(write => write.kind === 'set')).toHaveLength(
            1,
        );
    });
});
