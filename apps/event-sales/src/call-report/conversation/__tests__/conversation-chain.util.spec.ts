import {
    CONVERSATION_MAX_RECORDS,
    CONVERSATION_OTHER_ENTITY_GAP_SEC,
    CONVERSATION_OVERLAP_TOLERANCE_SEC,
    CONVERSATION_WINDOW_SEC,
} from '../conversation.const';
import {
    buildConversationChain,
    type ConversationCandidate,
} from '../conversation-chain.util';

const T0 = new Date('2026-11-20T10:00:00.000Z');
const at = (sec: number): Date => new Date(T0.getTime() + sec * 1000);

/** Сущность CRM по умолчанию: все записи — по одной сделке. */
const DEAL = 'deal:9001';

/** Кандидат: начало — секунда от T0 (null — без даты), длительность по телефонии. */
const cand = (
    transcriptionId: number,
    startSec: number | null,
    durationSec: number | null = 100,
    entity = DEAL,
): ConversationCandidate => ({
    transcriptionId,
    startedAt: startSec === null ? null : at(startSec),
    durationSec,
    entity,
});

/** Окна по умолчанию: одна сущность — 30 минут, разные — 10. */
const OPTIONS = {
    windowSec: CONVERSATION_WINDOW_SEC,
    maxRecords: 5,
    otherEntityWindowSec: CONVERSATION_OTHER_ENTITY_GAP_SEC,
};
const ids = (chain: readonly ConversationCandidate[]): number[] =>
    chain.map(item => item.transcriptionId);

describe('buildConversationChain: цепочка от якоря', () => {
    const three = [cand(1, 0), cand(2, 300), cand(3, 800, 50)];

    it('якорь в середине из трёх — цепочка в обе стороны, по времени', () => {
        expect(ids(buildConversationChain(2, three, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
    });

    it('якорь с краю — та же цепочка', () => {
        expect(ids(buildConversationChain(1, three, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
        expect(ids(buildConversationChain(3, three, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
    });

    it('порядок входа не важен: цепочка упорядочена по времени', () => {
        const shuffled = [three[2], three[0], three[1]];

        expect(ids(buildConversationChain(2, shuffled, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
    });

    it('одна запись без соседей — цепочка из неё', () => {
        expect(ids(buildConversationChain(7, [cand(7, 500)], OPTIONS))).toEqual(
            [7],
        );
    });

    it('сосед — ближайший по времени: дальняя запись за разрывом не подхватывается', () => {
        // 1 — далеко от 2; 2 и 3 рядом. Для якоря 3 цепочка [2, 3].
        const candidates = [cand(1, 0, 10), cand(2, 3000, 10), cand(3, 3500)];

        expect(ids(buildConversationChain(3, candidates, OPTIONS))).toEqual([
            2, 3,
        ]);
    });

    it('входной массив не меняется, дубли по номеру схлопываются', () => {
        const input = [cand(2, 300), cand(1, 0), cand(1, 0)];
        const snapshot = JSON.stringify(input);

        expect(ids(buildConversationChain(2, input, OPTIONS))).toEqual([1, 2]);
        expect(JSON.stringify(input)).toBe(snapshot);
    });
});

describe('buildConversationChain: окно между записями', () => {
    it('пауза ровно в окно — связаны', () => {
        const pair = [cand(1, 0), cand(2, 100 + CONVERSATION_WINDOW_SEC)];

        expect(ids(buildConversationChain(1, pair, OPTIONS))).toEqual([1, 2]);
    });

    it('пауза больше окна рвёт цепочку: у каждого своя', () => {
        const pair = [cand(1, 0), cand(2, 100 + CONVERSATION_WINDOW_SEC + 1)];

        expect(ids(buildConversationChain(1, pair, OPTIONS))).toEqual([1]);
        expect(ids(buildConversationChain(2, pair, OPTIONS))).toEqual([2]);
    });

    it('разрыв в середине: цепочка якоря не заходит за него', () => {
        const candidates = [
            cand(1, 0),
            cand(2, 300),
            cand(3, 20_000),
            cand(4, 20_300),
        ];

        expect(ids(buildConversationChain(2, candidates, OPTIONS))).toEqual([
            1, 2,
        ]);
        expect(ids(buildConversationChain(3, candidates, OPTIONS))).toEqual([
            3, 4,
        ]);
    });

    it('окно берётся из параметров, а не из умолчания', () => {
        const pair = [cand(1, 0), cand(2, 100 + 600)];

        expect(
            ids(
                buildConversationChain(1, pair, {
                    ...OPTIONS,
                    windowSec: 600,
                }),
            ),
        ).toEqual([1, 2]);
        expect(
            ids(
                buildConversationChain(1, pair, {
                    ...OPTIONS,
                    windowSec: 599,
                }),
            ),
        ).toEqual([1]);
    });

    it('длительность null считается нулём: пауза отсчитывается от начала', () => {
        const linked = [cand(1, 0, null), cand(2, CONVERSATION_WINDOW_SEC)];
        const cut = [cand(1, 0, null), cand(2, CONVERSATION_WINDOW_SEC + 1)];

        expect(ids(buildConversationChain(1, linked, OPTIONS))).toEqual([1, 2]);
        expect(ids(buildConversationChain(1, cut, OPTIONS))).toEqual([1]);
    });
});

describe('buildConversationChain: наложение записей по времени', () => {
    const overlap = (overlapSec: number) => [
        cand(1, 0, 100),
        cand(2, 100 - overlapSec),
    ];

    it('наложение в пределах допуска связывает, в том числе ровно на допуск', () => {
        for (const sec of [1, 30, CONVERSATION_OVERLAP_TOLERANCE_SEC]) {
            expect(
                ids(buildConversationChain(1, overlap(sec), OPTIONS)),
            ).toEqual([1, 2]);
        }
    });

    it('наложение больше допуска не связывает', () => {
        const pair = overlap(CONVERSATION_OVERLAP_TOLERANCE_SEC + 1);

        expect(ids(buildConversationChain(1, pair, OPTIONS))).toEqual([1]);
        expect(ids(buildConversationChain(2, pair, OPTIONS))).toEqual([2]);
    });
});

describe('buildConversationChain: даты', () => {
    it('кандидат без даты в цепочку не входит', () => {
        const candidates = [cand(1, 0), cand(9, null), cand(2, 300)];

        expect(ids(buildConversationChain(1, candidates, OPTIONS))).toEqual([
            1, 2,
        ]);
    });

    it('якорь без даты — цепочка из одного якоря, даже если рядом есть записи', () => {
        const candidates = [cand(1, 0), cand(9, null), cand(2, 300)];

        expect(ids(buildConversationChain(9, candidates, OPTIONS))).toEqual([
            9,
        ]);
    });

    it('Invalid Date считается отсутствием даты', () => {
        const broken: ConversationCandidate = {
            transcriptionId: 5,
            startedAt: new Date('нет'),
            durationSec: 10,
            entity: DEAL,
        };

        expect(
            ids(buildConversationChain(1, [cand(1, 0), broken], OPTIONS)),
        ).toEqual([1]);
        expect(
            ids(buildConversationChain(5, [cand(1, 0), broken], OPTIONS)),
        ).toEqual([5]);
    });
});

describe('buildConversationChain: пределы и пустые случаи', () => {
    const chainOf = (count: number): ConversationCandidate[] =>
        Array.from({ length: count }, (_, index) =>
            cand(index + 1, index * 300, 100),
        );

    it('ровно maxRecords записей — целая цепочка', () => {
        expect(
            ids(
                buildConversationChain(
                    3,
                    chainOf(CONVERSATION_MAX_RECORDS),
                    OPTIONS,
                ),
            ),
        ).toHaveLength(CONVERSATION_MAX_RECORDS);
    });

    it('длиннее maxRecords — это не разговор: цепочка из одного якоря', () => {
        expect(
            ids(
                buildConversationChain(
                    3,
                    chainOf(CONVERSATION_MAX_RECORDS + 1),
                    OPTIONS,
                ),
            ),
        ).toEqual([3]);
    });

    it('предел берётся из параметров', () => {
        expect(
            ids(
                buildConversationChain(2, chainOf(3), {
                    ...OPTIONS,
                    maxRecords: 2,
                }),
            ),
        ).toEqual([2]);
    });

    it('якоря нет среди кандидатов — пустой массив', () => {
        expect(buildConversationChain(99, chainOf(3), OPTIONS)).toEqual([]);
        expect(buildConversationChain(1, [], OPTIONS)).toEqual([]);
    });
});

describe('buildConversationChain: одинаковое время начала', () => {
    it('записи с одним startedAt упорядочиваются по номеру записи', () => {
        const candidates = [cand(20, 500, null), cand(10, 500, null)];

        expect(ids(buildConversationChain(20, candidates, OPTIONS))).toEqual([
            10, 20,
        ]);
        expect(ids(buildConversationChain(10, candidates, OPTIONS))).toEqual([
            10, 20,
        ]);
    });

    it('одинаковое время при длительной первой записи — наложение больше допуска, не связаны', () => {
        const candidates = [cand(20, 500, 300), cand(10, 500, 300)];

        expect(ids(buildConversationChain(20, candidates, OPTIONS))).toEqual([
            20,
        ]);
    });

    it('три записи с одним временем: порядок по номеру, цепочка целая', () => {
        const candidates = [
            cand(3, 0, null),
            cand(1, 0, null),
            cand(2, 0, null),
        ];

        expect(ids(buildConversationChain(2, candidates, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
    });
});
