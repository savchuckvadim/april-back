import type { TranscriptionPipelineView } from '@lib/call-lib';
import { completion } from '../conversation/__tests__/conversation-analysis.fixture';
import {
    CallAnalysisRerunService,
    rerunLabelsMode,
} from '../services/call-analysis-rerun.service';
import {
    callArg,
    callArgsOf,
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
        });

        expect(speakerLabels.prepareRow).toHaveBeenCalledWith(
            STORED_ROW,
            STORED_ROW.domain,
            'persist',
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

    it('догон с сохранёнными проходами по тексту без подписей — режим none', async () => {
        const speakerLabels = {
            prepareRow: jest.fn().mockResolvedValue({
                row: STORED_ROW,
                completions: [],
            }),
        };
        const { service } = makeService(speakerLabels);

        const outcome = await service.rerun({
            transcriptionId: '42',
            source: {},
            model: null,
            stored: { form: {} } as never,
        });

        expect(callArg(speakerLabels.prepareRow, 2)).toBe('none');
        expect(outcome?.speakerLabels).toBe(false);
        expect(outcome?.dto.usage).toBeUndefined();
    });

    it('разговор: прочие записи готовятся тем же режимом через восстановление', async () => {
        const speakerLabels = labeller();
        const { service, conversationSource } = makeService(speakerLabels);

        await service.rerun({
            transcriptionId: '42',
            source: { conversation: CONVERSATION },
            model: null,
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
});
