import type { TranscriptionPipelineView } from '@lib/call-lib';
import { CallAnalysisRerunService } from '../services/call-analysis-rerun.service';
import { applySpeakerLabels } from '../speaker-labels/speaker-labels-apply.util';
import {
    callArg,
    callArgsOf,
    rowWith,
    unlabelledSegments,
} from '../speaker-labels/__tests__/speaker-labels.fixture';

/**
 * Повторный разбор (переразбор, догон, test-retest, проверка разбора на
 * звонке) и разметка говорящих: звонок, разобранный до включения разметки,
 * размечается при первом повторном разборе, а модель и сверка цитат видят
 * размеченную строку. Склейка по сохранённому составу просит разметить и
 * прочие записи разговора.
 */

const STORED_ROW = rowWith(unlabelledSegments(2));

const LABELLED_ROW: TranscriptionPipelineView = {
    ...STORED_ROW,
    segments: applySpeakerLabels(unlabelledSegments(2), ['client', 'manager']),
};

function makeService(speakerLabels?: unknown) {
    const focusAnalysis = {
        run: jest
            .fn()
            .mockResolvedValue({ callType: 'presentation', summary: 'итог' }),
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
        { resolvePricing: jest.fn() } as never,
        conversationSource as never,
        speakerLabels as never,
    );

    return { service, focusAnalysis, conversationSource };
}

const INPUT = {
    transcriptionId: '42',
    source: {
        callType: 'cold',
        conversation: {
            records: [1, 2].map((transcriptionId, index) => ({
                order: index + 1,
                transcriptionId,
                activityId: `act-${transcriptionId}`,
                offsetSec: 0,
                durationSec: 60,
                gapSec: index === 0 ? null : 60,
            })),
        },
    },
    model: null,
};

describe('CallAnalysisRerunService: разметка говорящих', () => {
    it('строка размечается до разбора; модель и вызывающий получают подписи', async () => {
        const speakerLabels = {
            ensureSpeakerLabels: jest.fn().mockResolvedValue(LABELLED_ROW),
        };
        const { service, focusAnalysis, conversationSource } =
            makeService(speakerLabels);

        const outcome = await service.rerun(INPUT);

        expect(speakerLabels.ensureSpeakerLabels).toHaveBeenCalledWith(
            STORED_ROW,
            STORED_ROW.domain,
        );
        expect(callArg(focusAnalysis.run, 1)).toBe(
            '[00:00] Клиент: Реплика 0\n[00:05] Менеджер: Реплика 1',
        );
        expect(outcome?.row).toBe(LABELLED_ROW);
        expect(conversationSource.restore).toHaveBeenCalledWith(
            LABELLED_ROW,
            { records: INPUT.source.conversation.records },
            { labelSpeakers: true },
        );
    });

    it('сервис разметки не подключён — всё как раньше', async () => {
        const { service, focusAnalysis, conversationSource } = makeService();

        const outcome = await service.rerun(INPUT);

        expect(callArg(focusAnalysis.run, 1)).toBe(
            '[00:00] Реплика 0\n[00:05] Реплика 1',
        );
        expect(outcome?.row).toBe(STORED_ROW);
        expect(callArgsOf(conversationSource.restore)).toHaveLength(2);
    });
});
