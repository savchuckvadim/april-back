import type { MethodologyPassRaw } from '@lib/call-lib';
import {
    voteFieldsOfRaw,
    voteMethodologyAnswers,
} from '../contracts/methodology-pass-votes.contract';
import { parseMethodologyPass } from '../contracts/methodology-pass.contract';

type Point = MethodologyPassRaw['checkpoints'][number];

const at = (
    code: string,
    status: Point['status'],
    quote: string | null = null,
    startSec: number | null = null,
): Point => ({ code, status, quote, startSec, endSec: null });

const attempt = (...checkpoints: Point[]): MethodologyPassRaw => ({
    checkpoints,
    spirals: null,
});

const pointOf = (raw: MethodologyPassRaw | null, code: string) =>
    raw?.checkpoints.find(item => item.code === code);

/**
 * Сведение ответов попыток одного места (`passVotes: 3`, 04.12.2026):
 * вывод по пункту — большинством, расхождение без большинства —
 * «неустойчив».
 */
describe('voteMethodologyAnswers', () => {
    it('ответов нет — null; один ответ — он сам', () => {
        expect(voteMethodologyAnswers([])).toBeNull();
        const lone = attempt(at('a', 'done', 'цитата'));
        expect(voteMethodologyAnswers([lone])).toBe(lone);
    });

    it('три одинаковых — статус как есть, без голосов', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('a', 'missed')),
            attempt(at('a', 'missed')),
            attempt(at('a', 'missed')),
        ]);
        expect(pointOf(raw, 'a')).toEqual(at('a', 'missed'));
    });

    it('два против одного — большинство, голоса записаны', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('a', 'missed')),
            attempt(at('a', 'done', 'первая цитата')),
            attempt(at('a', 'done', 'вторая цитата')),
        ]);
        expect(pointOf(raw, 'a')).toEqual({
            ...at('a', 'done', 'первая цитата'),
            votes: { done: 2, missed: 1 },
        });
    });

    it('три разных — неустойчив: статус и цитата первой попытки, голоса', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('a', 'not_applicable', null)),
            attempt(at('a', 'done', 'цитата')),
            attempt(at('a', 'missed')),
        ]);
        expect(pointOf(raw, 'a')).toEqual({
            ...at('a', 'not_applicable'),
            unstable: true,
            votes: { done: 1, missed: 1, not_applicable: 1 },
        });
    });

    it('две попытки согласны — как есть, без голосов', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('a', 'done', 'цитата', 12)),
            attempt(at('a', 'done', 'другая', 40)),
        ]);
        expect(pointOf(raw, 'a')).toEqual(at('a', 'done', 'цитата', 12));
    });

    it('две попытки расходятся — неустойчив', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('a', 'missed')),
            attempt(at('a', 'done', 'цитата')),
        ]);
        expect(pointOf(raw, 'a')).toEqual({
            ...at('a', 'missed'),
            unstable: true,
            votes: { done: 1, missed: 1 },
        });
    });

    it('пункта нет в одной из трёх — голосуют две', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('b', 'done', 'b')),
            attempt(at('a', 'missed'), at('b', 'done', 'b')),
            attempt(at('a', 'missed'), at('b', 'done', 'b')),
        ]);
        expect(pointOf(raw, 'a')).toEqual(at('a', 'missed'));
        const split = voteMethodologyAnswers([
            attempt(at('b', 'done', 'b')),
            attempt(at('a', 'missed'), at('b', 'done', 'b')),
            attempt(at('a', 'done', 'цитата'), at('b', 'done', 'b')),
        ]);
        expect(pointOf(split, 'a')).toMatchObject({ unstable: true });
    });

    it('пункта нет в двух из трёх — единственный голос берётся как есть', () => {
        const raw = voteMethodologyAnswers([
            attempt(at('b', 'done', 'b')),
            attempt(at('b', 'done', 'b')),
            attempt(at('a', 'done', 'единственная'), at('b', 'done', 'b')),
        ]);
        expect(pointOf(raw, 'a')).toEqual(at('a', 'done', 'единственная'));
        expect(raw?.checkpoints.map(item => item.code)).toEqual(['b', 'a']);
    });

    it('цитата — из первой попытки, голосовавшей за итог и давшей цитату; не дала ни одна — цитаты нет', () => {
        const quoted = voteMethodologyAnswers([
            attempt(at('a', 'done', null)),
            attempt(at('a', 'missed', 'вместо этого')),
            attempt(at('a', 'done', 'вторая цитата', 30)),
        ]);
        expect(pointOf(quoted, 'a')).toEqual({
            ...at('a', 'done', 'вторая цитата', 30),
            votes: { done: 2, missed: 1 },
        });
        const bare = voteMethodologyAnswers([
            attempt(at('a', 'done', null)),
            attempt(at('a', 'missed', 'вместо этого', 5)),
            attempt(at('a', 'done', null)),
        ]);
        expect(pointOf(bare, 'a')).toEqual({
            ...at('a', 'done'),
            votes: { done: 2, missed: 1 },
        });
    });

    it('спирали — из первого ответа', () => {
        const spirals = [
            {
                need: 'н',
                feature: 'с',
                link: 'св',
                benefit: 'в',
                question: 'вопрос',
                clientAnswer: null,
                full: true,
            },
        ];
        const raw = voteMethodologyAnswers([
            { checkpoints: [], spirals },
            { checkpoints: [], spirals: [] },
        ]);
        expect(raw?.spirals).toBe(spirals);
    });
});

describe('признаки сведённого ответа при разборе ответа прохода', () => {
    it('unstable и голоса сохраняются, чужое отбрасывается', () => {
        expect(
            voteFieldsOfRaw({
                unstable: true,
                votes: { done: 1, missed: 2, bad: 3, not_applicable: -1 },
            }),
        ).toEqual({ unstable: true, votes: { done: 1, missed: 2 } });
        expect(voteFieldsOfRaw({ unstable: 'да', votes: 'много' })).toEqual({});
    });

    it('parseMethodologyPass: признаки — только с withVotes (сведённый ответ); у ответа модели отбрасываются', () => {
        const raw = {
            checkpoints: [
                {
                    code: 'a',
                    status: 'done',
                    quote: 'цитата',
                    startSec: null,
                    endSec: null,
                    unstable: true,
                    votes: { done: 1, missed: 1 },
                },
                {
                    code: 'b',
                    status: 'missed',
                    quote: null,
                    startSec: null,
                    endSec: null,
                },
            ],
            spirals: null,
        };
        expect(parseMethodologyPass(raw, ['a', 'b'])?.checkpoints).toEqual([
            at('a', 'done', 'цитата'),
            at('b', 'missed'),
        ]);
        const parsed = parseMethodologyPass(raw, ['a', 'b'], true);
        expect(parsed?.checkpoints).toEqual([
            {
                ...at('a', 'done', 'цитата'),
                unstable: true,
                votes: { done: 1, missed: 1 },
            },
            at('b', 'missed'),
        ]);
        expect(Object.keys(parsed?.checkpoints[1] ?? {})).toEqual([
            'code',
            'status',
            'quote',
            'startSec',
            'endSec',
        ]);
    });
});
