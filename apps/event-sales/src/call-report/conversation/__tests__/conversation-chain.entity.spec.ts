import { CONVERSATION_WINDOW_SEC } from '../conversation.const';
import {
    planConversationChain,
    type ConversationCandidate,
    type ConversationChainOptions,
} from '../conversation-chain.util';

/**
 * Цепочка записей разных сущностей CRM (перезвон из другой карточки):
 * цепочки своей сущности строятся как раньше, а соседние по времени цепочки
 * разных сущностей сцепляются короткой паузой. Состав одинаков от любой
 * записи цепочки.
 */

const T0 = new Date('2026-11-20T10:00:00.000Z');
const at = (sec: number): Date => new Date(T0.getTime() + sec * 1000);

const DEAL = 'deal:9001';
const CONTACT = 'contact:55';
const MINUTE = 60;

/** Окно разных сущностей по умолчанию — 10 минут. */
const OTHER_ENTITY_WINDOW_SEC = 10 * MINUTE;

/** Кандидат: сущность, начало — секунда от T0, длительность 100 секунд. */
const cand = (
    transcriptionId: number,
    entity: string,
    startSec: number,
    durationSec = 100,
): ConversationCandidate => ({
    transcriptionId,
    startedAt: at(startSec),
    durationSec,
    entity,
});

const OPTIONS: ConversationChainOptions = {
    windowSec: CONVERSATION_WINDOW_SEC,
    maxRecords: 5,
    otherEntityWindowSec: OTHER_ENTITY_WINDOW_SEC,
};

/** Окна разных сущностей нет — перезвон из другой карточки выключен. */
const OFF: ConversationChainOptions = {
    ...OPTIONS,
    otherEntityWindowSec: null,
};

const ids = (chain: readonly ConversationCandidate[]): number[] =>
    chain.map(item => item.transcriptionId);

/** Записи цепочки якоря. */
const chainRecords = (
    anchorId: number,
    candidates: readonly ConversationCandidate[],
    options: ConversationChainOptions,
): ConversationCandidate[] =>
    planConversationChain(anchorId, candidates, options).records;

/** Цепочка от каждой записи: номер якоря → номера цепочки. */
const chainsFrom = (
    candidates: readonly ConversationCandidate[],
    options = OPTIONS,
): Record<number, number[]> =>
    Object.fromEntries(
        candidates.map(item => [
            item.transcriptionId,
            ids(chainRecords(item.transcriptionId, candidates, options)),
        ]),
    );

/** Две записи: первая — сделка (0–100 с), вторая — контакт через `gapSec` после её конца. */
const pairWithGap = (gapSec: number) => [
    cand(1, DEAL, 0),
    cand(2, CONTACT, 100 + gapSec),
];

describe('planConversationChain: записи разных сущностей CRM', () => {
    it('пауза 9 минут — сцеплены, с обеих сторон одна цепочка', () => {
        expect(chainsFrom(pairWithGap(9 * MINUTE))).toEqual({
            1: [1, 2],
            2: [1, 2],
        });
    });

    it('пауза ровно 10 минут — сцеплены; 11 минут — нет', () => {
        expect(ids(chainRecords(2, pairWithGap(10 * MINUTE), OPTIONS))).toEqual(
            [1, 2],
        );
        expect(chainsFrom(pairWithGap(11 * MINUTE))).toEqual({
            1: [1],
            2: [2],
        });
    });

    it('окна разных сущностей нет (режим off) — не сцепляются даже через минуту', () => {
        expect(chainsFrom(pairWithGap(MINUTE), OFF)).toEqual({
            1: [1],
            2: [2],
        });
    });

    it('та же сущность — прежнее окно: 25 минут связаны; разные сущности через 25 минут — нет', () => {
        const same = [cand(1, DEAL, 0), cand(2, DEAL, 100 + 25 * MINUTE)];
        const other = [cand(1, DEAL, 0), cand(2, CONTACT, 100 + 25 * MINUTE)];

        expect(ids(chainRecords(2, same, OPTIONS))).toEqual([1, 2]);
        expect(ids(chainRecords(2, other, OPTIONS))).toEqual([2]);
    });

    it('наложение больше допуска не сцепляет и разные сущности', () => {
        expect(chainsFrom([cand(1, DEAL, 0), cand(2, CONTACT, 30)])).toEqual({
            1: [1],
            2: [2],
        });
    });

    it('сцепка идёт дальше по своей сущности новой записи: сделка → контакт → контакт по окну', () => {
        const candidates = [
            cand(1, DEAL, 0),
            cand(2, CONTACT, 100 + 2 * MINUTE),
            cand(3, CONTACT, 320 + 20 * MINUTE),
        ];

        expect(chainsFrom(candidates)).toEqual({
            1: [1, 2, 3],
            2: [1, 2, 3],
            3: [1, 2, 3],
        });
    });

    it('другая сделка того же менеджера — тоже другая сущность', () => {
        const pair = [cand(1, DEAL, 0), cand(2, 'deal:9002', 100 + MINUTE)];

        expect(ids(chainRecords(2, pair, OPTIONS))).toEqual([1, 2]);
    });
});

describe('planConversationChain: состав не зависит от якоря', () => {
    it('сделка D1 (0–5 мин), контакт C (7–12), сделка D2 с 24-й: от D1 и D2 — [D1, D2], от C — только C', () => {
        const candidates = [
            cand(1, DEAL, 0, 5 * MINUTE),
            cand(2, CONTACT, 7 * MINUTE, 5 * MINUTE),
            cand(3, DEAL, 24 * MINUTE, 5 * MINUTE),
        ];

        expect(chainsFrom(candidates)).toEqual({
            1: [1, 3],
            2: [2],
            3: [1, 3],
        });
    });

    it('тот же сценарий, сделка D2 дальше окна: [D1, C] от обоих, D2 одна', () => {
        const candidates = [
            cand(1, DEAL, 0, 5 * MINUTE),
            cand(2, CONTACT, 7 * MINUTE, 5 * MINUTE),
            cand(3, DEAL, 40 * MINUTE, 5 * MINUTE),
        ];

        expect(chainsFrom(candidates)).toEqual({
            1: [1, 2],
            2: [1, 2],
            3: [3],
        });
    });

    it('шесть звонков разным клиентам подряд через 2 минуты — у каждого своя цепочка из одной записи, без строки «не разговор»', () => {
        const candidates = Array.from({ length: 6 }, (_, index) =>
            cand(index + 1, `contact:${index + 1}`, index * (100 + 2 * MINUTE)),
        );

        expect(chainsFrom(candidates)).toEqual({
            1: [1],
            2: [2],
            3: [3],
            4: [4],
            5: [5],
            6: [6],
        });
        for (const item of candidates) {
            expect(
                planConversationChain(item.transcriptionId, candidates, OPTIONS)
                    .overlongLength,
            ).toBeNull();
        }
    });

    it('пять звонков разным клиентам подряд — одна сцепка от любого звонка (дальше решает модель)', () => {
        const candidates = Array.from({ length: 5 }, (_, index) =>
            cand(index + 1, `contact:${index + 1}`, index * (100 + 2 * MINUTE)),
        );

        for (const item of candidates) {
            expect(
                ids(chainRecords(item.transcriptionId, candidates, OPTIONS)),
            ).toEqual([1, 2, 3, 4, 5]);
        }
    });
});

describe('planConversationChain: запасная цепочка и предел', () => {
    /** Четыре записи сделки подряд и две записи контакта сразу за ними. */
    const candidates = [
        cand(1, DEAL, 0),
        cand(2, DEAL, 300),
        cand(3, DEAL, 600),
        cand(4, DEAL, 900),
        cand(5, CONTACT, 1100),
        cand(6, CONTACT, 1300),
    ];

    it('сцепка длиннее предела — у каждой записи цепочка своей сущности, строки «не разговор» нет', () => {
        expect(chainsFrom(candidates)).toEqual({
            1: [1, 2, 3, 4],
            2: [1, 2, 3, 4],
            3: [1, 2, 3, 4],
            4: [1, 2, 3, 4],
            5: [5, 6],
            6: [5, 6],
        });
        expect(
            planConversationChain(1, candidates, OPTIONS).overlongLength,
        ).toBeNull();
    });

    it('сцепка длиннее предела — сколько в ней записей (для строки журнала), от любой записи', () => {
        for (const anchorId of [1, 4, 5, 6]) {
            expect(
                planConversationChain(anchorId, candidates, OPTIONS)
                    .overlongJoinedLength,
            ).toBe(6);
        }
    });

    it('сцепка в пределе или окна разных сущностей нет — отметки о сцепке нет', () => {
        expect(
            planConversationChain(1, pairWithGap(2 * MINUTE), OPTIONS)
                .overlongJoinedLength,
        ).toBeNull();
        expect(
            planConversationChain(1, candidates, OFF).overlongJoinedLength,
        ).toBeNull();
    });

    it('и своя цепочка длиннее предела — якорь один; длина — своей сущности, без записей контакта', () => {
        const plan = planConversationChain(1, candidates, {
            ...OPTIONS,
            maxRecords: 3,
        });

        expect(ids(plan.records)).toEqual([1]);
        expect(plan.overlongLength).toBe(4);
        expect(plan.overlongJoinedLength).toBeNull();
    });

    it('якоря нет — пусто', () => {
        expect(planConversationChain(99, candidates, OPTIONS)).toEqual({
            records: [],
            overlongLength: null,
            overlongJoinedLength: null,
        });
    });
});
