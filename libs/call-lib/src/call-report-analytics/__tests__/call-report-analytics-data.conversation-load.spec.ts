import {
    CONVERSATION_QUERY as QUERY,
    analysisRecord,
    makeDataService as makeService,
    transcriptionRow,
    twoRecordConversation,
} from './analytics-conversation.fixture';

describe('CallReportAnalyticsDataService.load — ранние записи в отчёты не идут', () => {
    it('ранняя запись не звонок без разбора; у главной длительность всего разговора', async () => {
        const service = makeService(twoRecordConversation());

        const dataset = await service.load(QUERY);

        expect(dataset.rows.map(row => row.transcriptionId)).toEqual(['2']);
        expect(dataset.rows[0].durationSec).toBe(840);
        expect(dataset.totalCalls).toBe(1);
    });

    it('без разговоров выборка прежняя', async () => {
        const service = makeService({
            lite: [transcriptionRow('1', '7', '600')],
            ai: [analysisRecord('1', { callType: 'call' })],
        });

        const dataset = await service.load(QUERY);

        expect(dataset.rows).toHaveLength(1);
        expect(dataset.rows[0].durationSec).toBe(600);
        expect(dataset.totalCalls).toBe(1);
    });
});
