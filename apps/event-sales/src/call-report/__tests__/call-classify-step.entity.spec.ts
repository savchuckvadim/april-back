import { CallClassifyStepService } from '../services/call-classify-step.service';

/**
 * Запись классификации в ais несёт сущность звонка (сделка, лид, компания,
 * контакт) — по ней витрина находит звонок. Звонок без сущности пишется без
 * неё (30.11.2026: берём все звонки сотрудников отдела продаж).
 */
const BASE = { domain: 'test.bitrix24.ru', activityId: 101 };

const makeService = () => {
    const llm = {
        structuredCompletionWithUsage: jest.fn().mockResolvedValue({
            result: {
                callType: 'cold',
                interlocutorRole: 'secretary',
                confidence: 0.9,
                reason: 'Проход секретаря',
            },
            usage: { promptTokens: 1, completionTokens: 1, totalTokens: 2 },
            model: 'bitrix/bitrixgpt-5.5',
            provider: 'vibecode',
        }),
    };
    const aiService = { create: jest.fn().mockResolvedValue({ id: '1' }) };
    const service = new CallClassifyStepService(
        llm as never,
        { resolve: jest.fn().mockResolvedValue('инструкция') } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                codes: ['cold'],
                types: { cold: { code: 'cold', title: 'Холодный', focus: '' } },
            }),
        } as never,
        aiService as never,
    );
    return { service, aiService };
};

describe('CallClassifyStepService: сущность звонка в записи классификации', () => {
    it.each([
        [{ dealId: 555 }, 'deal', 555],
        [{ dealId: 66, entityType: 'lead' }, 'lead', 66],
        [{ dealId: 22, entityType: 'company' }, 'company', 22],
        [{ dealId: 11, entityType: 'contact' }, 'contact', 11],
    ])('задание %j → «%s» и номер %i', async (entity, type, id) => {
        const { service, aiService } = makeService();
        await service.run('текст', { ...BASE, ...entity } as never, '42');
        expect(aiService.create).toHaveBeenCalledWith(
            expect.objectContaining({ entity_type: type, entity_id: id }),
        );
    });

    it('звонок без сущности — запись без типа и номера сущности', async () => {
        const { service, aiService } = makeService();
        await service.run(
            'текст',
            { ...BASE, dealId: 0, entityType: 'none' } as never,
            '42',
        );
        const record = (
            aiService.create.mock.calls as unknown[][]
        )[0][0] as Record<string, unknown>;
        expect(record).not.toHaveProperty('entity_type');
        expect(record).not.toHaveProperty('entity_id');
    });
});
