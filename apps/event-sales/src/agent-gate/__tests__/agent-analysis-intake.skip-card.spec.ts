import { Logger } from '@nestjs/common';
import { AgentAnalysisIntakeService } from '../services/agent-analysis-intake.service';

/**
 * Приём разбора без карточки (skipCard): звонок без сделки и лида и догон
 * прошлых звонков. Запись ais есть, карточки «AI-анализ звонков» в Битриксе и
 * записей в таймлайне нет — молча, это не сбой.
 */
const ROW = {
    id: '42',
    domain: 'test.bitrix24.ru',
    activityId: '101',
    callStartedAt: new Date('2026-07-21T10:00:00Z'),
    text: 'текст',
    durationSec: '700',
    entityType: 'company',
    entityId: '22',
    userId: '7',
};

const DTO = {
    callType: 'presentation',
    summary: 'итог',
    needsFound: false,
    presentationDone: false,
};

/** Звонок по сделке: без skipCard разбор дублируется в таймлайн сделки. */
const DEAL_ROW = { ...ROW, entityType: 'deal', entityId: '555' };

function makeService(records: unknown[], row: typeof ROW = ROW) {
    const store = { findPipelineById: jest.fn().mockResolvedValue(row) };
    const aiService = {
        create: jest.fn().mockResolvedValue({ id: '9' }),
        update: jest.fn(),
        findByTranscriptionIds: jest.fn().mockResolvedValue(records),
    };
    const timeline = { addTimelineComment: jest.fn().mockResolvedValue({}) };
    const pbxService = {
        init: jest.fn().mockResolvedValue({ bitrix: { timeline } }),
    };
    const smartResolver = { resolve: jest.fn().mockResolvedValue(null) };
    const callPageLinks = { urlFor: jest.fn().mockResolvedValue(null) };
    const service = new AgentAnalysisIntakeService(
        store as never,
        aiService as never,
        pbxService as never,
        smartResolver as never,
        {} as never,
        {} as never,
        {} as never,
        callPageLinks as never,
    );
    return { service, aiService, pbxService, smartResolver, timeline };
}

describe('AgentAnalysisIntakeService: skipCard', () => {
    it('новая запись ais создаётся, а смарт и Битрикс не трогаются', async () => {
        const { service, aiService, pbxService, smartResolver } = makeService(
            [],
        );
        const result = await service.intake('42', 'agent', DTO, null, null, {
            skipCard: true,
        });
        expect(aiService.create).toHaveBeenCalledTimes(1);
        expect(smartResolver.resolve).not.toHaveBeenCalled();
        expect(pbxService.init).not.toHaveBeenCalled();
        expect(aiService.update).not.toHaveBeenCalled();
        expect(result).toEqual({
            aiId: '9',
            smartItemId: null,
            smartInstalled: false,
        });
    });

    it('звонок по сделке, карточки выключены на портале: ais есть, ни карточки, ни дубля разбора в таймлайн сделки', async () => {
        const { service, aiService, pbxService, smartResolver, timeline } =
            makeService([], DEAL_ROW);
        const result = await service.intake('42', 'agent', DTO, null, null, {
            skipCard: true,
        });
        expect(aiService.create).toHaveBeenCalledTimes(1);
        expect(smartResolver.resolve).not.toHaveBeenCalled();
        expect(pbxService.init).not.toHaveBeenCalled();
        expect(timeline.addTimelineComment).not.toHaveBeenCalled();
        expect(result).toEqual({
            aiId: '9',
            smartItemId: null,
            smartInstalled: false,
        });
    });

    it('звонок по сделке без флага — разбор дублируется в таймлайн сделки (то, что снимает skipCard)', async () => {
        const { service, timeline } = makeService([], DEAL_ROW);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        await service.intake('42', 'agent', DTO);
        expect(timeline.addTimelineComment).toHaveBeenCalledWith(
            expect.objectContaining({ ENTITY_ID: 555, ENTITY_TYPE: 'deal' }),
        );
    });

    it('без флага (как раньше) смарт опрашивается', async () => {
        const { service, smartResolver } = makeService([]);
        jest.spyOn(Logger.prototype, 'warn').mockImplementation(
            () => undefined,
        );
        await service.intake('42', 'agent', DTO);
        expect(smartResolver.resolve).toHaveBeenCalledTimes(1);
    });

    it('разбор уже есть с карточкой — возвращается как есть, карточка не дописывается', async () => {
        const { service, aiService, pbxService } = makeService([
            {
                id: '8',
                type: 'agent-analysis',
                status: 'done',
                report_item_id: '600',
            },
        ]);
        const result = await service.intake('42', 'agent', DTO, null, null, {
            skipCard: true,
        });
        expect(result).toEqual({
            aiId: '8',
            smartItemId: 600,
            smartInstalled: true,
        });
        expect(aiService.create).not.toHaveBeenCalled();
        expect(pbxService.init).not.toHaveBeenCalled();
    });

    it('разбор уже есть без карточки — карточка по нему тоже не создаётся', async () => {
        const { service, smartResolver, pbxService } = makeService([
            { id: '8', type: 'agent-analysis', status: 'done' },
        ]);
        const result = await service.intake('42', 'agent', DTO, null, null, {
            skipCard: true,
        });
        expect(result).toEqual({
            aiId: '8',
            smartItemId: null,
            smartInstalled: false,
        });
        expect(smartResolver.resolve).not.toHaveBeenCalled();
        expect(pbxService.init).not.toHaveBeenCalled();
    });
});
