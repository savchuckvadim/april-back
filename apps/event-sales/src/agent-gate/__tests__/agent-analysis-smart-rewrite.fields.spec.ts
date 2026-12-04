import { CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT } from '@lib/call-lib/call-report/services/call-report-smart-writer.const';
import {
    AgentAnalysisRewriteSource,
    AgentAnalysisSmartRewriteService,
} from '../services/agent-analysis-smart-rewrite.service';

/**
 * Перезапись карточки из сохранённой записи ais через настоящую сборку
 * полей и настоящий писатель (подменён только Битрикс): старые записи
 * получают свежие правила показа, а в запрос обновления уходят сбросы
 * чек-листов и «Не оценивался» — и ничего лишнего (03.12.2026).
 */

const ROW = {
    id: '42',
    domain: 'test.bitrix24.ru',
    activityId: '101',
    callId: 'ext_1',
    callStartedAt: new Date('2026-11-10T10:00:00Z'),
    text: 'текст',
    segments: null,
    durationSec: '700',
    entityType: 'deal',
    entityId: '555',
    userId: '7',
};

const makeService = () => {
    const update = jest.fn().mockResolvedValue({ result: {} });
    const bitrix = {
        api: {
            domain: 'test.bitrix24.ru',
            call: jest.fn().mockResolvedValue({
                result: { COMPANY_ID: '33', ASSIGNED_BY_ID: '317' },
            }),
        },
        item: {
            list: jest
                .fn()
                .mockResolvedValue({ result: { items: [{ id: 700 }] } }),
            update,
            add: jest.fn(),
        },
        timeline: { addTimelineComment: jest.fn().mockResolvedValue({}) },
    };
    const service = new AgentAnalysisSmartRewriteService(
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        {
            update: jest.fn().mockResolvedValue({ id: '18' }),
            findByTranscriptionIds: jest.fn().mockResolvedValue([]),
        } as never,
        { init: jest.fn().mockResolvedValue({ bitrix }) } as never,
        {
            resolve: jest.fn().mockResolvedValue({
                entityTypeId: 1056,
                typeId: 128,
                ufKeyByCode: {},
                enumItems: {},
            }),
        } as never,
        { resolve: jest.fn().mockResolvedValue({ mainDealId: 555 }) } as never,
        { filterAgentDeals: jest.fn().mockResolvedValue({}) } as never,
    );
    /** Поля единственного crm.item.update. */
    const sent = (): Record<string, unknown> => {
        expect(update).toHaveBeenCalledTimes(1);
        return (update.mock.calls[0] as unknown[])[2] as Record<
            string,
            unknown
        >;
    };
    return { service, sent };
};

const recordOf = (
    userResult: Record<string, unknown>,
): AgentAnalysisRewriteSource => ({
    id: '18',
    transcription_id: '42',
    provider: 'call-report-analyzer',
    user_result: { summary: 'Итог анализа', ...userResult },
});

const hvostKeysOf = (fields: Record<string, unknown>): string[] =>
    Object.keys(fields).filter(key => /^ufCrm128Hvost/.test(key));

describe('AgentAnalysisSmartRewriteService: перезапись карточки из сохранённой записи', () => {
    it('запись до 18.11 (не презентация, «Хвост» пройден, процент без скрипта): 12 галочек 0, «Не оценивался», процента нет', async () => {
        const { service, sent } = makeService();

        const outcome = await service.rewrite(
            recordOf({
                callType: 'cold',
                hvostDone: true,
                hvostAnalysis: '1. ЖЕЛАНИЕ РАБОТАТЬ — ✓',
                hvostSteps: {
                    desire: true,
                    offered: true,
                    priceReaction: true,
                    decisionProcess: true,
                    decisionWay: true,
                },
                fiveKDone: true,
                fiveKItems: { client: true, company: true },
                scriptCompliance: 40,
            }),
        );

        expect(outcome).toEqual({ kind: 'written', itemId: 700 });
        const fields = sent();
        expect(fields).toMatchObject({
            ufCrm128HvostDone: 0,
            ufCrm128HvostDesire: 0,
            ufCrm128HvostOffered: 0,
            ufCrm128HvostPriceReaction: 0,
            ufCrm128HvostDecisionProcess: 0,
            ufCrm128HvostDecisionWay: 0,
            ufCrm128FiveKDone: 0,
            ufCrm128FiveKClient: 0,
            ufCrm128FiveKCompany: 0,
            ufCrm128FiveKColleagues: 0,
            ufCrm128FiveKCompetitor: 0,
            ufCrm128FiveKCriteria: 0,
            ufCrm128HvostAnalysis:
                CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT,
            ufCrm128FiveKAnalysis:
                CALL_REPORT_SMART_CHECKLIST_NOT_ASSESSED_TEXT,
        });
        expect(fields).not.toHaveProperty('ufCrm128ScriptCompliance');
    });

    it('запись со старыми ключами пунктов «Хвоста» (offer/complect…): ключей пунктов в запросе нет', async () => {
        const { service, sent } = makeService();

        await service.rewrite(
            recordOf({
                callType: 'presentation',
                hvostDone: true,
                hvostSteps: {
                    offer: true,
                    complect: true,
                    price: true,
                    decisionDate: true,
                    dateAgreed: true,
                },
            }),
        );

        const keys = hvostKeysOf(sent());
        keys.forEach(key =>
            expect(key).not.toMatch(
                /(Offer|Complect|Price|DecisionDate|DateAgreed)$/,
            ),
        );
        [
            'ufCrm128HvostDesire',
            'ufCrm128HvostOffered',
            'ufCrm128HvostPriceReaction',
            'ufCrm128HvostDecisionProcess',
            'ufCrm128HvostDecisionWay',
        ].forEach(key => expect(keys).not.toContain(key));
    });
});
