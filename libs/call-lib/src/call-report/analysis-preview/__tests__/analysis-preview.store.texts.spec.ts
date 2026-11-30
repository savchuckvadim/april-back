import { AnalysisPreviewStore } from '../analysis-preview.store';
import {
    ANALYSIS_PREVIEW_TTL_SEC,
    analysisPreviewKey,
    queuedAnalysisPreview,
    type AnalysisPreviewResult,
    type AnalysisPreviewState,
} from '../analysis-preview.types';
import type {
    AnalysisPreviewTexts,
    AnalysisPreviewTextSet,
} from '../analysis-preview-texts.types';

/**
 * Состояние проверки с блоком текстов: запись в Redis целиком, без обрезки,
 * со прежним сроком хранения; старое состояние без блока читается как раньше.
 */

const DATA = {
    previewId: '0b9f1c9e-6f0e-4a59-9f2b-0f7a8c1d2e3f',
    domain: 'gsr.bitrix24.ru',
    transcriptionId: '184523',
};

/** Длинный текст разбора (десятки килобайт, как у разговора на час). */
const longText = (label: string): string =>
    `${label}: ${'менеджер объяснял возможности системы клиенту. '.repeat(120)}`;

/** Набор текстов с большим числом разделов, возражений и пунктов методики. */
const bigTexts = (label: string): AnalysisPreviewTextSet => ({
    summary: longText(`${label} резюме`),
    recommendations: Array.from({ length: 30 }, (_, index) =>
        longText(`${label} рекомендация ${index}`),
    ),
    sections: Array.from({ length: 7 }, (_, index) => ({
        title: `Раздел ${index}`,
        analysis: longText(`${label} разбор ${index}`),
        alternatives: Array.from({ length: 5 }, (_, at) =>
            longText(`${label} вариант ${index}.${at}`),
        ),
    })),
    objections: Array.from({ length: 20 }, (_, index) => ({
        objection: longText(`${label} возражение ${index}`),
        handled: index % 2 === 0,
    })),
    methodology: {
        checkpoints: Array.from({ length: 40 }, (_, index) => ({
            title: `Пункт ${index}`,
            status: 'выполнен',
            comment: longText(`${label} комментарий ${index}`),
        })),
    },
});

const doneState = (result: AnalysisPreviewResult): AnalysisPreviewState => ({
    ...queuedAnalysisPreview(DATA, new Date('2026-11-28T12:00:00.000Z')),
    status: 'done',
    result,
});

/** Итог проверки; блок текстов — только если он задан. */
const resultOf = (texts?: AnalysisPreviewTexts): AnalysisPreviewResult => ({
    promptVersion: 'focus-v3.6-2026-11-26',
    callType: 'presentation',
    durationSec: 3600,
    scoreBefore: 6,
    scoreAfter: 7,
    sections: [],
    points: [],
    coverage: [],
    incompleteParts: [],
    tokens: 61250,
    ...(texts ? { texts } : {}),
});

const TEXTS: AnalysisPreviewTexts = {
    after: bigTexts('после'),
    before: bigTexts('до'),
};

/** Redis в памяти: что записали, то и читаем. */
function makeStore() {
    const saved = new Map<string, string>();
    const client = {
        set: jest.fn((key: string, value: string) => {
            saved.set(key, value);

            return Promise.resolve('OK');
        }),
        get: jest.fn((key: string) => Promise.resolve(saved.get(key) ?? null)),
    };
    const store = new AnalysisPreviewStore({
        getClient: () => client,
    } as never);

    return { store, client };
}

describe('AnalysisPreviewStore: состояние с текстами разбора', () => {
    it('пишется целиком, без обрезки, со сроком хранения час', async () => {
        const { store, client } = makeStore();
        const state = doneState(resultOf(TEXTS));

        await store.write(state);

        const [key, json, mode, ttl] = client.set.mock.calls[0] as unknown[];
        expect(key).toBe(analysisPreviewKey(DATA.previewId));
        expect(json).toBe(JSON.stringify(state));
        // Текстов на сотни килобайт: размер состояния заметно вырос.
        expect((json as string).length).toBeGreaterThan(500_000);
        expect(mode).toBe('EX');
        expect(ttl).toBe(ANALYSIS_PREVIEW_TTL_SEC);
        expect(ANALYSIS_PREVIEW_TTL_SEC).toBe(3600);
    });

    it('читается обратно: тексты «до» и «после» на месте, ни одна строка не потеряна', async () => {
        const { store } = makeStore();
        const state = doneState(resultOf(TEXTS));
        await store.write(state);

        const read = await store.read(DATA.previewId);

        expect(read).toEqual(state);
        expect(read?.result?.texts?.after.sections).toHaveLength(7);
        expect(
            read?.result?.texts?.before?.methodology?.checkpoints,
        ).toHaveLength(40);
    });

    it('состояние, записанное до появления блока текстов, читается как раньше', async () => {
        const { store } = makeStore();
        const old = doneState(resultOf());
        await store.write(old);

        const read = await store.read(DATA.previewId);

        expect(read).toEqual(old);
        expect(read?.result).not.toHaveProperty('texts');
    });
});
