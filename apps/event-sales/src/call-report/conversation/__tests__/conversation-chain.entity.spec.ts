import {
    CONVERSATION_OTHER_ENTITY_GAP_SEC,
    CONVERSATION_WINDOW_SEC,
} from '../conversation.const';
import {
    buildConversationChain,
    type ConversationCandidate,
} from '../conversation-chain.util';

/**
 * Цепочка записей разных сущностей CRM (ослабленный ключ поиска): запись
 * другой сущности встаёт в цепочку только при паузе не больше короткого окна
 * и только когда связанного соседа той же сущности нет. Записи одной
 * сущности связываются по прежнему окну.
 */

const T0 = new Date('2026-11-20T10:00:00.000Z');
const at = (sec: number): Date => new Date(T0.getTime() + sec * 1000);

const DEAL = 'deal:9001';
const CONTACT = 'contact:55';
const MINUTE = 60;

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

const OPTIONS = {
    windowSec: CONVERSATION_WINDOW_SEC,
    maxRecords: 5,
    otherEntityWindowSec: CONVERSATION_OTHER_ENTITY_GAP_SEC,
};

const ids = (chain: readonly ConversationCandidate[]): number[] =>
    chain.map(item => item.transcriptionId);

/** Две записи: первая — сделка (0–100 с), вторая — контакт через `gapSec` после её конца. */
const pairWithGap = (gapSec: number) => [
    cand(1, DEAL, 0),
    cand(2, CONTACT, 100 + gapSec),
];

describe('buildConversationChain: записи разных сущностей CRM', () => {
    it('пауза 9 минут — связаны с обеих сторон', () => {
        const pair = pairWithGap(9 * MINUTE);

        expect(ids(buildConversationChain(1, pair, OPTIONS))).toEqual([1, 2]);
        expect(ids(buildConversationChain(2, pair, OPTIONS))).toEqual([1, 2]);
    });

    it('пауза ровно 10 минут — связаны; 11 минут — нет', () => {
        expect(
            ids(buildConversationChain(2, pairWithGap(10 * MINUTE), OPTIONS)),
        ).toEqual([1, 2]);
        const far = pairWithGap(11 * MINUTE);
        expect(ids(buildConversationChain(1, far, OPTIONS))).toEqual([1]);
        expect(ids(buildConversationChain(2, far, OPTIONS))).toEqual([2]);
    });

    it('та же сущность — прежнее окно: 25 минут связаны, а у разных сущностей те же 25 минут — нет', () => {
        const same = [cand(1, DEAL, 0), cand(2, DEAL, 100 + 25 * MINUTE)];
        const other = [cand(1, DEAL, 0), cand(2, CONTACT, 100 + 25 * MINUTE)];

        expect(ids(buildConversationChain(2, same, OPTIONS))).toEqual([1, 2]);
        expect(ids(buildConversationChain(2, other, OPTIONS))).toEqual([2]);
    });

    it('окно разных сущностей null — записи разных сущностей не связываются (как до ослабления)', () => {
        const pair = pairWithGap(2 * MINUTE);

        expect(
            ids(
                buildConversationChain(1, pair, {
                    ...OPTIONS,
                    otherEntityWindowSec: null,
                }),
            ),
        ).toEqual([1]);
    });

    it('наложение больше допуска не связывает и разные сущности', () => {
        const pair = [cand(1, DEAL, 0), cand(2, CONTACT, 30)];

        expect(ids(buildConversationChain(1, pair, OPTIONS))).toEqual([1]);
    });

    it('связанный сосед той же сущности важнее: запись другой сущности между ними не встаёт в цепочку', () => {
        // 1 — сделка; 2 — контакт через 2 мин; 3 — снова сделка через 20 мин после 1.
        const candidates = [
            cand(1, DEAL, 0),
            cand(2, CONTACT, 100 + 2 * MINUTE),
            cand(3, DEAL, 100 + 20 * MINUTE),
        ];

        expect(ids(buildConversationChain(1, candidates, OPTIONS))).toEqual([
            1, 3,
        ]);
        expect(ids(buildConversationChain(3, candidates, OPTIONS))).toEqual([
            1, 3,
        ]);
    });

    it('сосед той же сущности дальше окна — берётся запись другой сущности при короткой паузе', () => {
        const candidates = [
            cand(1, DEAL, 0),
            cand(2, CONTACT, 100 + 3 * MINUTE),
            cand(3, DEAL, 100 + 40 * MINUTE),
        ];

        expect(ids(buildConversationChain(1, candidates, OPTIONS))).toEqual([
            1, 2,
        ]);
    });

    it('цепочка идёт дальше по сущности новой записи: сделка → контакт → контакт по окну', () => {
        const candidates = [
            cand(1, DEAL, 0),
            cand(2, CONTACT, 100 + 2 * MINUTE),
            cand(3, CONTACT, 320 + 20 * MINUTE),
        ];

        expect(ids(buildConversationChain(1, candidates, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
        expect(ids(buildConversationChain(3, candidates, OPTIONS))).toEqual([
            1, 2, 3,
        ]);
    });

    it('другая сделка того же менеджера — тоже другая сущность', () => {
        const pair = [cand(1, DEAL, 0), cand(2, 'deal:9002', 100 + MINUTE)];

        expect(ids(buildConversationChain(2, pair, OPTIONS))).toEqual([1, 2]);
    });
});

describe('buildConversationChain: предел записей с ослабленным ключом', () => {
    /** Четыре записи сделки подряд и две записи контакта сразу за ними. */
    const candidates = [
        cand(1, DEAL, 0),
        cand(2, DEAL, 300),
        cand(3, DEAL, 600),
        cand(4, DEAL, 900),
        cand(5, CONTACT, 1100),
        cand(6, CONTACT, 1300),
    ];

    it('записи другой сущности удлинили цепочку за предел — цепочка только по своей сущности', () => {
        expect(ids(buildConversationChain(1, candidates, OPTIONS))).toEqual([
            1, 2, 3, 4,
        ]);
    });

    it('и своя цепочка длиннее предела — цепочка из одного якоря', () => {
        expect(
            ids(
                buildConversationChain(1, candidates, {
                    ...OPTIONS,
                    maxRecords: 3,
                }),
            ),
        ).toEqual([1]);
    });

    it('без предела — все шесть записей', () => {
        expect(
            buildConversationChain(1, candidates, {
                ...OPTIONS,
                maxRecords: Number.MAX_SAFE_INTEGER,
            }),
        ).toHaveLength(6);
    });
});
