import { AgentCallPackageService } from '../services/agent-call-package.service';
import { AgentSpeakerLabelsService } from '../services/agent-speaker-labels.service';

/**
 * Внешний агент и ранние записи разговора из нескольких записей: ранняя
 * запись с действующей пометкой в список ожидания не попадает, а запрос
 * пакета по ней отвечает так же, как для уже разобранной (hasAgentAnalysis).
 */

const row = (id: string): Record<string, unknown> => ({
    id,
    dedupKey: `test.bitrix24.ru:${id}`,
    domain: 'test.bitrix24.ru',
    activityId: `10${id}`,
    callId: null,
    callStartedAt: null,
    provider: 'yandex',
    status: 'done',
    text: 'текст звонка',
    durationSec: '700',
    entityType: 'deal',
    entityId: '555',
    userId: null,
    createdAt: new Date(),
    updatedAt: new Date(),
});

/** Пометка ранней записи: разбор у записи 9. */
const marker = (
    transcriptionId: string,
    over: Record<string, unknown> = {},
) => ({
    id: `m${transcriptionId}`,
    type: 'conversation-record',
    status: 'done',
    transcription_id: transcriptionId,
    user_result: { mainTranscriptionId: 9, order: 1 },
    ...over,
});

const makeService = (rows: Record<string, unknown>[], records: unknown[]) => {
    const store = {
        findDonePipeline: jest.fn().mockResolvedValue(rows),
        findPipelineById: jest.fn().mockResolvedValue(rows[0]),
    };
    const aiService = {
        findByTranscriptionIds: jest.fn().mockResolvedValue(records),
    };
    const empty = {
        deal: null,
        company: null,
        contact: null,
        historyCandidates: [],
        kpiCandidates: [],
        dealCandidates: { salesBase: [], salesPresentation: [], salesXo: [] },
        companyFields: [],
    };
    const bitrixContext = {
        load: jest.fn().mockResolvedValue(empty),
        empty: jest.fn().mockReturnValue(empty),
    };
    const registry = { codes: [], types: {}, source: 'builtin' };
    const callTypeRegistry = {
        resolve: jest.fn().mockResolvedValue(registry),
        builtin: jest.fn().mockReturnValue(registry),
    };

    return new AgentCallPackageService(
        store as never,
        aiService as never,
        bitrixContext as never,
        callTypeRegistry as never,
        new AgentSpeakerLabelsService({ getByDomain: jest.fn() } as never),
    );
};

describe('AgentCallPackageService: ранние записи разговора', () => {
    describe('listPending', () => {
        it('запись с действующей пометкой в список ожидания не попадает, остальные — как раньше', async () => {
            const service = makeService(
                [row('1'), row('2'), row('3')],
                [marker('2')],
            );

            const pending = await service.listPending(undefined, 20);

            expect(pending.map(call => call.transcriptionId)).toEqual([
                '1',
                '3',
            ]);
        });

        it('лимит набирается из следующих записей: ранние не занимают места', async () => {
            const service = makeService(
                [row('1'), row('2'), row('3'), row('4')],
                [marker('1'), marker('2')],
            );

            const pending = await service.listPending(undefined, 2);

            expect(pending.map(call => call.transcriptionId)).toEqual([
                '3',
                '4',
            ]);
        });

        it('снятая пометка (superseded) или нечитаемая запись не прячут звонок', async () => {
            const service = makeService(
                [row('1'), row('2')],
                [
                    marker('1', { status: 'superseded' }),
                    marker('2', { user_result: 'мусор' }),
                ],
            );

            const pending = await service.listPending(undefined, 20);

            expect(pending.map(call => call.transcriptionId)).toEqual([
                '1',
                '2',
            ]);
        });

        it('без пометок поведение прежнее: ждут звонки без разбора агента', async () => {
            const service = makeService(
                [row('1'), row('2')],
                [{ type: 'agent-analysis', transcription_id: '2' }],
            );

            const pending = await service.listPending(undefined, 20);

            expect(pending.map(call => call.transcriptionId)).toEqual(['1']);
        });
    });

    describe('getPackage', () => {
        it('ранняя запись отвечает как уже разобранная: hasAgentAnalysis = true, пакет отдаётся', async () => {
            const service = makeService([row('2')], [marker('2')]);

            const pack = await service.getPackage('2');

            expect(pack.call.hasAgentAnalysis).toBe(true);
            expect(pack.call.transcriptionId).toBe('2');
        });

        it('обычная запись без разбора: hasAgentAnalysis = false, как раньше', async () => {
            const service = makeService([row('2')], []);

            const pack = await service.getPackage('2');

            expect(pack.call.hasAgentAnalysis).toBe(false);
        });

        it('снятая пометка ранней записью не считает: hasAgentAnalysis = false', async () => {
            const service = makeService(
                [row('2')],
                [marker('2', { status: 'superseded' })],
            );

            const pack = await service.getPackage('2');

            expect(pack.call.hasAgentAnalysis).toBe(false);
        });
    });
});
