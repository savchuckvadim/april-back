import { readConversationBlock } from '@lib/call-lib';
import {
    conversationBlockOf,
    placementsOf,
    sameConversationRecords,
} from '../conversation-block.util';
import { withConversation } from '../conversation-dto.util';
import {
    completion,
    conversationRows,
    makeResolution,
} from './conversation-analysis.fixture';
import type { AgentCallAnalysisDto } from '../../../agent-gate/dto/agent-analysis-request.dto';

const DTO = {
    callType: 'presentation',
    summary: 'итог',
} as AgentCallAnalysisDto;

describe('conversationBlockOf', () => {
    it('блок — копия мест записей разговора по порядку', () => {
        const resolution = makeResolution(conversationRows(3));
        const block = conversationBlockOf(resolution);

        expect(block?.records.map(record => record.transcriptionId)).toEqual([
            1, 2, 3,
        ]);
        expect(block?.records.map(record => record.order)).toEqual([1, 2, 3]);
        expect(block?.records[0]).not.toBe(placementsOf(resolution)[0]);
        // Читается готовой функцией чтения блока из user_result.
        expect(readConversationBlock({ conversation: block })).toEqual(block);
    });

    it('склейки нет — null', () => {
        const resolution = makeResolution(conversationRows(2));
        resolution.source = { ...resolution.source, conversation: null };

        expect(conversationBlockOf(resolution)).toBeNull();
    });
});

describe('sameConversationRecords', () => {
    const block = (ids: number[]) => ({
        records: ids.map((transcriptionId, index) => ({
            order: index + 1,
            transcriptionId,
            activityId: null,
            offsetSec: 0,
            durationSec: 60,
            gapSec: null,
        })),
    });

    it('те же записи в том же порядке — тот же разговор', () => {
        expect(sameConversationRecords(block([1, 2]), block([1, 2]))).toBe(
            true,
        );
    });

    it('разговор вырос, порядок другой, одиночный разбор — не тот же', () => {
        expect(sameConversationRecords(block([1, 2]), block([1, 2, 3]))).toBe(
            false,
        );
        expect(sameConversationRecords(block([2, 1]), block([1, 2]))).toBe(
            false,
        );
        expect(sameConversationRecords(null, block([1, 2]))).toBe(false);
        expect(sameConversationRecords(block([1, 2]), null)).toBe(false);
    });

    it('оба null — совпадают', () => {
        expect(sameConversationRecords(null, null)).toBe(true);
    });
});

describe('withConversation', () => {
    it('кладёт состав разговора в разбор и не меняет исходный', () => {
        const resolution = makeResolution(conversationRows(2));
        const result = withConversation(DTO, resolution);

        expect(result.conversation?.records).toHaveLength(2);
        expect(result.summary).toBe('итог');
        expect(DTO.conversation).toBeUndefined();
    });

    it('расход проверок «это продолжение?» входит в расход разбора', () => {
        const resolution = makeResolution(conversationRows(2), {
            completions: [completion(100), completion(50)],
        });
        const result = withConversation(
            {
                ...DTO,
                usage: {
                    tokens: 1000,
                    promptTokens: 900,
                    completionTokens: 100,
                    calls: 5,
                    callsWithUsage: 5,
                    model: 'm',
                },
            },
            resolution,
        );

        expect(result.usage).toMatchObject({
            tokens: 1150,
            promptTokens: 1030,
            completionTokens: 120,
            calls: 7,
            callsWithUsage: 7,
        });
    });

    it('проверок не было (все ответы из кэша) — расход разбора прежний', () => {
        const usage = {
            tokens: 1000,
            promptTokens: null,
            completionTokens: null,
            calls: 5,
            callsWithUsage: 5,
            model: null,
        };
        const result = withConversation(
            { ...DTO, usage },
            makeResolution(conversationRows(2)),
        );

        expect(result.usage).toBe(usage);
    });
});
