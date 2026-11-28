import 'reflect-metadata';
import { Logger } from '@nestjs/common';
import { plainToInstance } from 'class-transformer';
import { validate } from 'class-validator';
import { DECORATORS } from '@nestjs/swagger/dist/constants';
import type { ConversationBlock } from '@lib/call-lib';
import { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { buildAgentAnalysisRecord } from '../services/agent-analysis-smart-input.mapper';
import { prepareAgentAnalysis } from '../services/agent-analysis-prepare.util';

/**
 * Как блок состава разговора проходит через разбор: служебное поле
 * `conversation` ставит код, из тела запроса внешнего агента оно вырезается,
 * нормализация и подготовка его не теряют, запись ais кладёт его в
 * `user_result.conversation`.
 */

const BLOCK: ConversationBlock = {
    records: [
        {
            order: 1,
            transcriptionId: 1,
            activityId: '501',
            offsetSec: 0,
            durationSec: 60,
            gapSec: null,
        },
        {
            order: 2,
            transcriptionId: 2,
            activityId: '502',
            offsetSec: 60,
            durationSec: 60,
            gapSec: 30,
        },
    ],
};

const REQUIRED = {
    callType: 'presentation',
    summary: 'Итог разбора',
    needsFound: false,
    presentationDone: false,
};

const logger = () => {
    const instance = new Logger('test');
    jest.spyOn(instance, 'log').mockImplementation(() => undefined);

    return instance;
};

describe('служебное поле conversation в разборе', () => {
    afterEach(() => jest.restoreAllMocks());

    it('из тела запроса внешнего агента вырезается: чужой состав подсунуть нельзя', async () => {
        const instance = plainToInstance(AgentCallAnalysisDto, {
            ...REQUIRED,
            conversation: BLOCK,
        });

        const errors = await validate(instance, { whitelist: true });

        expect(errors).toEqual([]);
        expect(instance.conversation).toBeUndefined();
    });

    it('в описание API (Swagger) не попадает', () => {
        const keys = (
            Reflect.getMetadata(
                DECORATORS.API_MODEL_PROPERTIES_ARRAY,
                AgentCallAnalysisDto.prototype,
            ) as string[]
        ).map(key => key.slice(1));

        expect(keys).not.toContain('conversation');
    });

    it('нормализация и подготовка разбора его не теряют (вместе с расходом)', () => {
        const prepared = prepareAgentAnalysis(
            '2',
            'call-report-analyzer',
            {
                ...REQUIRED,
                conversation: BLOCK,
                usage: {
                    tokens: 10,
                    promptTokens: 8,
                    completionTokens: 2,
                    calls: 1,
                    callsWithUsage: 1,
                    model: 'm',
                },
            } as AgentCallAnalysisDto,
            120,
            logger(),
            null,
        );

        expect(prepared.conversation).toEqual(BLOCK);
        expect(prepared.usage?.tokens).toBe(10);
    });

    it('запись ais кладёт блок в user_result.conversation', () => {
        const record = buildAgentAnalysisRecord({
            row: {
                id: '2',
                domain: 'test.bitrix24.ru',
                activityId: '502',
                entityType: 'deal',
                entityId: '9001',
            } as never,
            agentName: 'call-report-analyzer',
            dto: { ...REQUIRED, conversation: BLOCK } as AgentCallAnalysisDto,
            classifierCallType: null,
            classifierMismatch: false,
        });

        expect(record.user_result).toMatchObject({ conversation: BLOCK });
    });

    it('у одиночной записи блока в user_result нет', () => {
        const record = buildAgentAnalysisRecord({
            row: {
                id: '2',
                domain: 'test.bitrix24.ru',
                activityId: '502',
            } as never,
            agentName: 'call-report-analyzer',
            dto: REQUIRED as AgentCallAnalysisDto,
            classifierCallType: null,
            classifierMismatch: false,
        });

        expect(
            (record.user_result as Record<string, unknown>).conversation,
        ).toBeUndefined();
    });
});
