import { Logger } from '@nestjs/common';
import { AgentAnalysisIntakeService } from '../services/agent-analysis-intake.service';

/**
 * Приём разбора после повторного распознавания звонка (ignoreSuperseded):
 * старые классификация и разбор замещены (`superseded`) нарочно, и новый
 * разбор должен лечь рядом, а не отдать старую карточку. Без флага —
 * прежнее поведение: замещённая запись без преемника держит идемпотентность
 * (agent-analysis-intake.active-record.spec.ts).
 */
const ROW = {
    id: '42',
    domain: 'test.bitrix24.ru',
    activityId: '101',
    callStartedAt: new Date('2026-07-21T10:00:00Z'),
    text: 'текст',
    durationSec: '700',
    entityType: 'deal',
    entityId: '555',
    userId: '7',
};

const DTO = {
    callType: 'presentation',
    summary: 'итог',
    needsFound: false,
    presentationDone: false,
};

const OLD_ANALYSIS = {
    id: '1',
    type: 'agent-analysis',
    status: 'superseded',
    report_item_id: '500',
};
const OLD_CLASSIFY = {
    id: '3',
    type: 'call-classify',
    status: 'superseded',
    result: 'cold',
};

function makeService(records: unknown[]) {
    const store = { findPipelineById: jest.fn().mockResolvedValue(ROW) };
    const aiService = {
        create: jest.fn().mockResolvedValue({ id: '9' }),
        update: jest.fn(),
        findByTranscriptionIds: jest.fn().mockResolvedValue(records),
    };
    const service = new AgentAnalysisIntakeService(
        store as never,
        aiService as never,
        { init: jest.fn() } as never,
        // Смарт на портале не установлен: запись только в БД.
        { resolve: jest.fn().mockResolvedValue(null) } as never,
        {} as never,
        {} as never,
        {} as never,
        { urlFor: jest.fn().mockResolvedValue(null) } as never,
    );
    return { service, aiService };
}

describe('AgentAnalysisIntakeService: ignoreSuperseded', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
    });
    afterEach(() => jest.restoreAllMocks());

    it('только замещённый разбор + флаг → новая запись ais создаётся, старая карточка не возвращается', async () => {
        const { service, aiService } = makeService([OLD_ANALYSIS]);
        const result = await service.intake('42', 'agent', DTO, null, null, {
            ignoreSuperseded: true,
        });
        expect(aiService.create).toHaveBeenCalledTimes(1);
        expect(aiService.create).toHaveBeenCalledWith(
            expect.objectContaining({
                type: 'agent-analysis',
                transcription_id: '42',
            }),
        );
        expect(result.aiId).toBe('9');
    });

    it('без флага замещённый разбор по-прежнему держит идемпотентность (прежнее поведение)', async () => {
        const { service, aiService } = makeService([OLD_ANALYSIS]);
        const result = await service.intake('42', 'agent', DTO);
        expect(aiService.create).not.toHaveBeenCalled();
        expect(result.aiId).toBe('1');
    });

    it('флаг + уже есть новый активный разбор (повтор задания) → идемпотентность по нему, дубля нет', async () => {
        const { service, aiService } = makeService([
            OLD_ANALYSIS,
            {
                id: '8',
                type: 'agent-analysis',
                status: 'done',
                report_item_id: '600',
            },
        ]);
        const result = await service.intake('42', 'agent', DTO, null, null, {
            ignoreSuperseded: true,
        });
        expect(aiService.create).not.toHaveBeenCalled();
        expect(result).toEqual({
            aiId: '8',
            smartItemId: 600,
            smartInstalled: true,
        });
    });

    it('тип от классификатора берётся из действующей классификации, замещённая не учитывается', async () => {
        const { service, aiService } = makeService([
            OLD_CLASSIFY,
            {
                id: '10',
                type: 'call-classify',
                status: 'done',
                result: 'presentation',
            },
        ]);
        await service.intake('42', 'agent', DTO, null, null, {
            ignoreSuperseded: true,
        });
        const record = (aiService.create.mock.calls as unknown[][])[0][0] as {
            user_result: { classifierCallType: string };
        };
        expect(record.user_result.classifierCallType).toBe('presentation');
    });

    it('флаг не задан — классификатор берётся по-старому: первая запись с результатом', async () => {
        const { service, aiService } = makeService([
            OLD_CLASSIFY,
            {
                id: '10',
                type: 'call-classify',
                status: 'done',
                result: 'presentation',
            },
        ]);
        await service.intake('42', 'agent', DTO);
        const record = (aiService.create.mock.calls as unknown[][])[0][0] as {
            user_result: { classifierCallType: string };
        };
        expect(record.user_result.classifierCallType).toBe('cold');
    });
});
