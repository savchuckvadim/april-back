import type { TranscriptionPipelineView } from '@lib/call-lib';
import { completion } from '../conversation/__tests__/conversation-analysis.fixture';
import {
    CallAnalysisRerunService,
    rerunLabelsMode,
    storedPassesLabelled,
} from '../services/call-analysis-rerun.service';
import {
    callArg,
    callArgsOf,
    LABELS_ON,
    labelledSegments,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';

/**
 * Повторный разбор (переразбор, догон, test-retest, проверка разбора на
 * звонке) и подписи говорящих: режим разметки по вызывающему, у догона с
 * сохранёнными проходами — без новой разметки, расход разметки — в расходе
 * разбора, в итоге — была ли у модели расшифровка с подписями.
 */

const STORED_ROW = rowWith(unlabelledSegments(2));

/** Сохранённые проходы неполного разбора — в том виде, как их пишет конвейер. */
const PASSES = { promptVersion: 'v', passes: { form: {} } };

const LABELLED_ROW: TranscriptionPipelineView = {
    ...STORED_ROW,
    segments: labelledSegments(2),
};

const CONVERSATION = {
    records: [1, 2].map((transcriptionId, index) => ({
        order: index + 1,
        transcriptionId,
        activityId: `act-${transcriptionId}`,
        offsetSec: 0,
        durationSec: 60,
        gapSec: index === 0 ? null : 60,
    })),
};

function makeService(speakerLabels?: { prepareRow: jest.Mock }) {
    const focusAnalysis = {
        run: jest.fn().mockResolvedValue({
            callType: 'presentation',
            summary: 'итог',
        }),
    };
    const conversationSource = {
        restore: jest.fn().mockResolvedValue({ conversation: null }),
    };
    const service = new CallAnalysisRerunService(
        { findPipelineById: jest.fn().mockResolvedValue(STORED_ROW) } as never,
        focusAnalysis as never,
        {
            build: jest.fn().mockResolvedValue({}),
            renderForPrompt: jest.fn().mockReturnValue(''),
        } as never,
        {
            resolvePricing: jest
                .fn()
                .mockResolvedValue({ perThousand: 1, byProvider: {} }),
        } as never,
        conversationSource as never,
        speakerLabels as never,
    );

    return { service, focusAnalysis, conversationSource };
}

const labeller = () => ({
    prepareRow: jest.fn().mockResolvedValue({
        row: LABELLED_ROW,
        completions: [completion(40)],
    }),
});

describe('rerunLabelsMode', () => {
    it('без сохранённых проходов — режим вызывающего, по умолчанию persist', () => {
        expect(rerunLabelsMode({ source: {} })).toBe('persist');
        expect(rerunLabelsMode({ source: {}, speakerLabels: 'memory' })).toBe(
            'memory',
        );
        // test-retest повторяет режим исходного разбора (T3).
        expect(rerunLabelsMode({ source: {}, speakerLabels: 'none' })).toBe(
            'none',
        );
        expect(rerunLabelsMode({ source: {}, speakerLabels: 'stored' })).toBe(
            'stored',
        );
    });

    it('сохранённые проходы по тексту без подписей — без подписей; с подписями — сохранённые', () => {
        const stored = { form: {} } as never;

        expect(rerunLabelsMode({ source: {}, stored })).toBe('none');
        expect(
            rerunLabelsMode({
                source: { extra: { speakerLabels: true } },
                stored,
                speakerLabels: 'memory',
            }),
        ).toBe('stored');
    });
});

describe('CallAnalysisRerunService: подписи говорящих', () => {
    it('строка готовится по режиму persist до разбора; модель и вызывающий видят подписи, расход разметки — в разборе', async () => {
        const speakerLabels = labeller();
        const { service, focusAnalysis } = makeService(speakerLabels);

        const outcome = await service.rerun({
            transcriptionId: '42',
            source: { callType: 'cold' },
            model: null,
            speakerLabelsSettings: LABELS_ON,
        });

        // Настройки — те, что прочитал вызывающий (T1): разметка их не читает.
        expect(speakerLabels.prepareRow).toHaveBeenCalledWith(
            STORED_ROW,
            STORED_ROW.domain,
            'persist',
            LABELS_ON,
        );
        expect(callArg(focusAnalysis.run, 1)).toContain('Менеджер: Фраза 0');
        expect(outcome?.row).toBe(LABELLED_ROW);
        expect(outcome?.speakerLabels).toBe(true);
        expect(outcome?.dto.usage?.tokens).toBe(40);
        expect(outcome?.usage).toMatchObject({ tokens_count: 40 });
    });

    it('проверка разбора на звонке — режим memory', async () => {
        const speakerLabels = labeller();
        const { service } = makeService(speakerLabels);

        await service.rerun({
            transcriptionId: '42',
            source: {},
            model: null,
            speakerLabels: 'memory',
        });

        expect(callArg(speakerLabels.prepareRow, 2)).toBe('memory');
    });

    it('догон с сохранёнными проходами без отметки и без метки записи (прежние проходы) — режим none, проходы берутся (T6)', async () => {
        const speakerLabels = {
            prepareRow: jest.fn().mockResolvedValue({
                row: STORED_ROW,
                completions: [],
            }),
        };
        const { service, focusAnalysis } = makeService(speakerLabels);

        const outcome = await service.rerun({
            transcriptionId: '42',
            source: {},
            model: null,
            stored: PASSES,
            speakerLabelsSettings: LABELS_ON,
        });

        expect(callArg(speakerLabels.prepareRow, 2)).toBe('none');
        // Реплики, что видела модель, — и для проверки вердиктов методики.
        expect(callArg(focusAnalysis.run, 4)).toEqual({
            stored: PASSES,
            segments: STORED_ROW.segments,
        });
        expect(outcome?.speakerLabels).toBe(false);
        expect(outcome).not.toHaveProperty('storedDropped');
        expect(outcome?.dto.usage).toBeUndefined();
    });

    it('разговор: прочие записи готовятся тем же режимом через восстановление', async () => {
        const speakerLabels = labeller();
        const { service, conversationSource } = makeService(speakerLabels);

        await service.rerun({
            transcriptionId: '42',
            source: { conversation: CONVERSATION },
            model: null,
            speakerLabelsSettings: LABELS_ON,
        });

        const [row, block, options] = callArgsOf(
            conversationSource.restore,
        ) as [
            TranscriptionPipelineView,
            unknown,
            {
                prepareRow: (
                    row: TranscriptionPipelineView,
                ) => Promise<unknown>;
            },
        ];
        expect(row).toBe(LABELLED_ROW);
        expect(block).toEqual(CONVERSATION);
        await expect(options.prepareRow(STORED_ROW)).resolves.toBe(
            LABELLED_ROW,
        );
        expect(speakerLabels.prepareRow).toHaveBeenLastCalledWith(
            STORED_ROW,
            STORED_ROW.domain,
            'persist',
            LABELS_ON,
        );
    });

    it('разметка не подключена — всё как раньше: та же строка, без метки в итоге', async () => {
        const { service, focusAnalysis, conversationSource } = makeService();

        const outcome = await service.rerun({
            transcriptionId: '42',
            source: { conversation: CONVERSATION },
            model: null,
        });

        expect(callArg(focusAnalysis.run, 1)).toBe(
            '[00:00] Фраза 0 без подписи говорящего\n[00:05] Фраза 1 без подписи говорящего',
        );
        expect(outcome?.row).toBe(STORED_ROW);
        expect(outcome).not.toHaveProperty('speakerLabels');
        expect(callArgsOf(conversationSource.restore)).toHaveLength(2);
    });

    describe('разговор (R7): метка итога — по склейке, которую видела модель', () => {
        const restoredWith = (segments: typeof LABELLED_ROW.segments) => ({
            conversation: { records: [] },
            transcript: 'СКЛЕЙКА',
            segments,
            durationSec: 120,
        });

        it('склейка с подписями — speakerLabels true', async () => {
            const { service, conversationSource } = makeService(labeller());
            conversationSource.restore.mockResolvedValue(
                restoredWith(labelledSegments(2)),
            );

            const outcome = await service.rerun({
                transcriptionId: '42',
                source: { conversation: CONVERSATION },
                model: null,
            });

            expect(outcome?.conversation).not.toBeNull();
            expect(outcome?.speakerLabels).toBe(true);
        });

        it('склейка без подписей (одна запись не разметилась) — false, хоть главная и размечена', async () => {
            const { service, conversationSource } = makeService(labeller());
            conversationSource.restore.mockResolvedValue(
                restoredWith(unlabelledSegments(2)),
            );

            const outcome = await service.rerun({
                transcriptionId: '42',
                source: { conversation: CONVERSATION },
                model: null,
            });

            expect(outcome?.row).toBe(LABELLED_ROW);
            expect(outcome?.speakerLabels).toBe(false);
        });
    });
});

describe('сохранённые проходы догона и подписи (R5)', () => {
    it('storedPassesLabelled: своя отметка проходов важнее метки записи', () => {
        expect(
            storedPassesLabelled({
                source: { extra: { speakerLabels: true } },
                stored: { ...PASSES, speakerLabels: false },
            }),
        ).toBe(false);
        expect(
            storedPassesLabelled({
                source: {},
                stored: { ...PASSES, speakerLabels: true },
            }),
        ).toBe(true);
        expect(
            storedPassesLabelled({
                source: { extra: { speakerLabels: true } },
                stored: PASSES,
            }),
        ).toBe(true);
        expect(
            rerunLabelsMode({
                source: {},
                stored: { ...PASSES, speakerLabels: true },
            }),
        ).toBe('stored');
    });

    it('проходы шли с подписями, а прогон их не видит (разметку выключили) — проходы не смешиваются, разбор целиком', async () => {
        const speakerLabels = {
            prepareRow: jest
                .fn()
                .mockResolvedValue({ row: STORED_ROW, completions: [] }),
        };
        const { service, focusAnalysis } = makeService(speakerLabels);

        const outcome = await service.rerun({
            transcriptionId: '42',
            source: {},
            model: null,
            stored: { ...PASSES, speakerLabels: true },
        });

        expect(callArg(speakerLabels.prepareRow, 2)).toBe('stored');
        // Проходы отброшены — в опциях только реплики для проверки вердиктов.
        expect(callArg(focusAnalysis.run, 4)).toEqual({
            segments: STORED_ROW.segments,
        });
        expect(outcome?.speakerLabels).toBe(false);
        // Вызывающий заменит ими сохранённые проходы независимо от числа (T5).
        expect(outcome?.storedDropped).toBe(true);
    });

    it('вид проходов совпадает с прогоном — проходы берутся', async () => {
        const speakerLabels = {
            prepareRow: jest
                .fn()
                .mockResolvedValue({ row: LABELLED_ROW, completions: [] }),
        };
        const { service, focusAnalysis } = makeService(speakerLabels);
        const stored = { ...PASSES, speakerLabels: true };

        const outcome = await service.rerun({
            transcriptionId: '42',
            source: {},
            model: null,
            stored,
        });

        expect(callArg(focusAnalysis.run, 4)).toEqual({
            stored,
            segments: LABELLED_ROW.segments,
        });
        expect(outcome).not.toHaveProperty('storedDropped');
    });
});
