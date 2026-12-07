import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';

/**
 * Стадия TRANSCRIBE, повторное распознавание «только расшифровка»: после
 * удачи строка получает новый текст, классификация и разбор остаются
 * действующими, на разбор ставится метка; сбой метки не роняет стадию;
 * неудача — ничего не меняется; обычный режим замещает записи, как раньше.
 */
const PAYLOAD = {
    domain: 'test.bitrix24.ru',
    activityId: 101,
    dealId: 555,
    durationSec: 700,
    callerUserId: 7,
    retranscribe: true,
};

const TEXT_ONLY = { ...PAYLOAD, textOnly: true };

const RECORDS = [
    { id: '1', type: 'call-classify', status: 'done' },
    {
        id: '2',
        type: 'agent-analysis',
        status: 'done',
        user_result: { callType: 'cold', manualCallType: 'decision' },
    },
    { id: '3', type: 'agent-analysis', status: 'superseded' },
];

const makeDeps = (options: { routerError?: Error } = {}) => {
    const bitrix = {
        activity: {
            getAllFresh: jest.fn().mockResolvedValue({
                activities: [
                    {
                        ID: '101',
                        OWNER_ID: '555',
                        OWNER_TYPE_ID: '2',
                        FILES: [{ id: 9, url: 'http://f' }],
                    },
                ],
            }),
        },
        batch: { file: { get: jest.fn() } },
        api: {
            callBatchWithConcurrency: jest
                .fn()
                .mockResolvedValue([
                    { result: { 9: { DOWNLOAD_URL: 'http://download' } } },
                ]),
        },
    };
    const router = {
        transcribe: options.routerError
            ? jest.fn().mockRejectedValue(options.routerError)
            : jest.fn().mockResolvedValue({
                  text: 'Новый текст разговора',
                  provider: 'bitrix-vibecode',
                  segments: null,
              }),
    };
    const store = {
        findPipelineByDedupKey: jest.fn().mockResolvedValue({
            id: '42',
            status: 'done',
            text: 'Старый текст',
            provider: 'yandex',
        }),
        startPipeline: jest.fn(),
        finishPipeline: jest.fn((id: string) => Promise.resolve({ id })),
    };
    const aiService = {
        findByTranscriptionIds: jest.fn().mockResolvedValue(RECORDS),
        update: jest.fn((id: string) => Promise.resolve({ id })),
    };
    global.fetch = jest.fn().mockResolvedValue({
        ok: true,
        arrayBuffer: () => Promise.resolve(new ArrayBuffer(4)),
    }) as never;
    const useCase = new CallReportPipelineUseCase(
        { init: jest.fn().mockResolvedValue({ bitrix }) } as never,
        router as never,
        store as never,
        aiService as never,
        {} as never,
        {} as never,
        {} as never,
        {} as never,
        { get: jest.fn() } as never,
    );
    return { useCase, store, aiService };
};

describe('CallReportPipelineUseCase.executeTranscribe: «только расшифровка»', () => {
    it('текст заменён; записи не замещены; метка — на действующей записи разбора, остальной user_result цел', async () => {
        const { useCase, store, aiService } = makeDeps();
        await expect(useCase.executeTranscribe(TEXT_ONLY)).resolves.toEqual({
            transcriptionId: '42',
            provider: 'bitrix-vibecode',
        });
        expect(store.finishPipeline).toHaveBeenCalledWith(
            '42',
            expect.objectContaining({
                status: 'done',
                text: 'Новый текст разговора',
            }),
        );
        expect(aiService.update).toHaveBeenCalledTimes(1);
        expect(aiService.update).toHaveBeenCalledWith('2', {
            user_result: {
                callType: 'cold',
                manualCallType: 'decision',
                transcriptReplacedAt: expect.any(String) as unknown,
            },
        });
    });

    it('сбой метки не роняет распознавание', async () => {
        const { useCase, aiService } = makeDeps();
        aiService.update.mockRejectedValue(new Error('база недоступна'));
        await expect(useCase.executeTranscribe(TEXT_ONLY)).resolves.toEqual(
            expect.objectContaining({ transcriptionId: '42' }),
        );
    });

    it('распознавание не удалось — ни текста, ни метки', async () => {
        const { useCase, store, aiService } = makeDeps({
            routerError: new Error('Яндекс не ответил'),
        });
        await expect(useCase.executeTranscribe(TEXT_ONLY)).rejects.toThrow(
            'Яндекс не ответил',
        );
        expect(store.finishPipeline).not.toHaveBeenCalled();
        expect(aiService.update).not.toHaveBeenCalled();
    });

    it('обычный режим не изменился: действующие классификация и разбор получают superseded', async () => {
        const { useCase, aiService } = makeDeps();
        await useCase.executeTranscribe(PAYLOAD);
        expect(aiService.update.mock.calls).toEqual([
            ['1', { status: 'superseded' }],
            ['2', { status: 'superseded' }],
        ]);
    });
});
