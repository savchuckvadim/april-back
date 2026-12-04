import { checkCheckpointQuotes } from '../methodology-verify';
import type { CheckpointResult } from '../methodology-result.types';
import { methodologyPassVotesOf } from '../methodology-stability.types';
import { parseMethodology } from '../methodology.validator';

const CONFIG = {
    code: 'votes-test',
    title: 'Голосование',
    version: '1.0.0',
    types: ['presentation'],
    checkpoints: [
        {
            code: 'pres.needs',
            title: 'Выяснил задачи',
            types: ['presentation'],
            evidence: 'quote',
            mandatory: true,
        },
    ],
};

/** Голосование прохода (`passVotes`, 04.12.2026): конфиг и проверка цитат. */
describe('валидатор: passVotes', () => {
    it('допустимы только 1 и 3; значение — в конфиге без потерь', () => {
        for (const passVotes of [1, 3]) {
            const parsed = parseMethodology({ ...CONFIG, passVotes });
            expect(parsed.ok).toBe(true);
            if (parsed.ok) expect(parsed.value.passVotes).toBe(passVotes);
        }
        for (const passVotes of [2, 0, '3', true, 5]) {
            const parsed = parseMethodology({ ...CONFIG, passVotes });
            expect(parsed.ok ? [] : parsed.errors).toEqual([
                'passVotes: 1 (каждый запрос прохода один раз) или 3 (каждый запрос трижды, вывод по пункту — большинством)',
            ]);
        }
    });

    it('нет поля или null — ключа нет, по умолчанию один запрос', () => {
        for (const config of [CONFIG, { ...CONFIG, passVotes: null }]) {
            const parsed = parseMethodology(config);
            expect(parsed.ok).toBe(true);
            if (!parsed.ok) continue;
            expect(parsed.value).not.toHaveProperty('passVotes');
            expect(methodologyPassVotesOf(parsed.value)).toBe(1);
        }
    });
});

describe('проверка цитат: неустойчивые пункты не проверяются', () => {
    it('неустойчивый «выполнен» в проверку не идёт: вердикта у него всё равно нет', () => {
        const point = (over: Partial<CheckpointResult>): CheckpointResult => ({
            code: 'pres.needs',
            title: 'Выяснил задачи',
            status: 'done',
            mandatory: true,
            source: 'model',
            quote: 'Такой фразы в разговоре не было вовсе никогда',
            startSec: null,
            endSec: null,
            ...over,
        });
        const methodology = {
            checkpoints: [
                {
                    code: 'pres.needs',
                    title: 'Выяснил задачи',
                    types: ['presentation' as const],
                    evidence: 'quote' as const,
                    mandatory: true,
                },
            ],
        };
        const segments = [
            {
                startSec: 0,
                endSec: 5,
                speaker: 'manager' as const,
                text: 'Какие задачи вы сейчас решаете в отделе закупок?',
            },
        ];
        expect(
            checkCheckpointQuotes(methodology, [point({})], segments).disputes,
        ).toEqual({ 'pres.needs': ['quote_not_found'] });
        expect(
            checkCheckpointQuotes(
                methodology,
                [point({ unstable: true, votes: { done: 1, missed: 1 } })],
                segments,
            ),
        ).toEqual({ disputes: {}, located: [], unchecked: [], unplaced: [] });
    });
});
