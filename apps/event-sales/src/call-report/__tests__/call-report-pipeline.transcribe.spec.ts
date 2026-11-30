import {
    isPortalStubTranscript,
    PortalStubTranscriptError,
    YandexCallBusyError,
} from '@lib/call-lib';
import { CallReportPipelineUseCase } from '../use-cases/call-report-pipeline.use-case';

/**
 * Стадия TRANSCRIBE: запись-заглушка портала — сбой распознавания, а не
 * текст (ноябрь 2026); повторное распознавание из админки идёт мимо
 * сохранённого текста и ничего не трогает, пока не удалось.
 */
const STUB = 'Пожалуйста подождите завершение обработки';

const DOMAIN = 'test.bitrix24.ru';

const DEDUP = `${DOMAIN}:101`;

const PAYLOAD = {
    domain: DOMAIN,
    activityId: 101,
    dealId: 555,
    durationSec: 700,
    callerUserId: 7,
};

const DONE_ROW = {
    id: '42',
    status: 'done',
    text: 'Старый текст разговора',
    provider: 'yandex',
};

interface Options {
    existing?: Record<string, unknown> | null;
    routerText?: string;
    routerError?: Error;
    stubGuard?: boolean;
    /** Записи ais строки: классификация и разбор (активные и замещённые). */
    records?: Record<string, unknown>[];
}

const makeDeps = (options: Options = {}) => {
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
                  text: options.routerText ?? 'Новый текст разговора',
                  provider: 'bitrix-vibecode',
                  segments: null,
              }),
    };
    const order: string[] = [];
    const store = {
        findPipelineByDedupKey: jest
            .fn()
            .mockResolvedValue(options.existing ?? null),
        startPipeline: jest.fn().mockResolvedValue({ id: '77' }),
        finishPipeline: jest.fn((id: string, input: { status: string }) => {
            order.push(`finish:${input.status}`);
            return Promise.resolve({ id });
        }),
    };
    const aiService = {
        findByTranscriptionIds: jest
            .fn()
            .mockResolvedValue(options.records ?? []),
        update: jest.fn((id: string) => {
            order.push(`supersede:${id}`);
            return Promise.resolve({ id });
        }),
    };
    const stubGuard =
        options.stubGuard === false
            ? undefined
            : {
                  assertNotStub: jest.fn((text: string) =>
                      isPortalStubTranscript(text)
                          ? Promise.reject(
                                new PortalStubTranscriptError(
                                    'из дела 101',
                                    1,
                                    3,
                                ),
                            )
                          : Promise.resolve(),
                  ),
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
        undefined,
        stubGuard as never,
    );
    return { useCase, router, store, aiService, stubGuard, order };
};

describe('CallReportPipelineUseCase.executeTranscribe: заглушка портала', () => {
    it('распознавание вернуло заглушку → строка error, расшифровка не сохраняется, отказ PortalStubTranscriptError', async () => {
        const { useCase, store } = makeDeps({ routerText: STUB });
        await expect(useCase.executeTranscribe(PAYLOAD)).rejects.toBeInstanceOf(
            PortalStubTranscriptError,
        );
        expect(store.finishPipeline).toHaveBeenCalledTimes(1);
        expect(store.finishPipeline).toHaveBeenCalledWith('77', {
            status: 'error',
        });
        // Ни одного сохранения с текстом: заглушка не становится расшифровкой.
        expect(store.finishPipeline).not.toHaveBeenCalledWith(
            '77',
            expect.objectContaining({ status: 'done' }),
        );
    });

    it('страж получает текст, ключ звонка и подпись «из дела N»', async () => {
        const { useCase, stubGuard } = makeDeps({ routerText: STUB });
        await useCase.executeTranscribe(PAYLOAD).catch(() => undefined);
        expect(stubGuard?.assertNotStub).toHaveBeenCalledWith(STUB, {
            key: DEDUP,
            domain: DOMAIN,
            label: 'из дела 101',
        });
    });

    it('повтор заглушки с таймкодами — тоже сбой', async () => {
        const { useCase } = makeDeps({
            routerText: `[00:00] ${STUB}\n[00:03] ${STUB}`,
        });
        await expect(useCase.executeTranscribe(PAYLOAD)).rejects.toBeInstanceOf(
            PortalStubTranscriptError,
        );
    });

    it('обычный короткий текст — не заглушка, строка done', async () => {
        const { useCase, store } = makeDeps({ routerText: 'Алло, слушаю' });
        await expect(useCase.executeTranscribe(PAYLOAD)).resolves.toEqual({
            transcriptionId: '77',
            provider: 'bitrix-vibecode',
        });
        expect(store.finishPipeline).toHaveBeenCalledWith(
            '77',
            expect.objectContaining({ status: 'done', text: 'Алло, слушаю' }),
        );
    });

    it('без стража заглушек (старые сборки) конвейер работает как раньше', async () => {
        const { useCase, store } = makeDeps({
            routerText: STUB,
            stubGuard: false,
        });
        await expect(useCase.executeTranscribe(PAYLOAD)).resolves.toBeDefined();
        expect(store.finishPipeline).toHaveBeenCalledWith(
            '77',
            expect.objectContaining({ status: 'done' }),
        );
    });

    it('замок Яндекса занят — строку ошибкой по-прежнему не помечаем', async () => {
        const { useCase, store } = makeDeps({
            routerError: new YandexCallBusyError('x'),
        });
        await expect(useCase.executeTranscribe(PAYLOAD)).rejects.toBeInstanceOf(
            YandexCallBusyError,
        );
        expect(store.finishPipeline).not.toHaveBeenCalled();
    });

    it('звонок уже распознан (done с текстом) — берётся сохранённый текст, без распознавания и стража', async () => {
        const { useCase, router, stubGuard, store } = makeDeps({
            existing: DONE_ROW,
        });
        await expect(useCase.executeTranscribe(PAYLOAD)).resolves.toEqual({
            transcriptionId: '42',
            provider: 'yandex',
        });
        expect(router.transcribe).not.toHaveBeenCalled();
        expect(stubGuard?.assertNotStub).not.toHaveBeenCalled();
        expect(store.startPipeline).not.toHaveBeenCalled();
    });
});

describe('CallReportPipelineUseCase.executeTranscribe: повторное распознавание', () => {
    const RETRANSCRIBE = { ...PAYLOAD, retranscribe: true };
    const ACTIVE_RECORDS = [
        { id: '1', type: 'call-classify', status: 'done' },
        { id: '2', type: 'agent-analysis', status: 'done' },
        { id: '3', type: 'agent-analysis', status: 'superseded' },
        { id: '4', type: 'call-resume', status: 'done' },
    ];

    it('идёт мимо сохранённого текста: запись распознаётся заново с флагом fresh', async () => {
        const { useCase, router } = makeDeps({ existing: DONE_ROW });
        await useCase.executeTranscribe(RETRANSCRIBE);
        expect(router.transcribe).toHaveBeenCalledTimes(1);
        expect(router.transcribe).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                callKey: DEDUP,
                fresh: true,
            }),
        );
    });

    it('обычное распознавание флага fresh не ставит', async () => {
        const { useCase, router } = makeDeps();
        await useCase.executeTranscribe(PAYLOAD);
        expect(
            (router.transcribe.mock.calls as unknown[][])[0][0],
        ).not.toHaveProperty('fresh');
    });

    it('строка не уходит в «обработку» заранее: startPipeline не зовётся, новый текст пишется в ту же строку', async () => {
        const { useCase, store } = makeDeps({ existing: DONE_ROW });
        await expect(useCase.executeTranscribe(RETRANSCRIBE)).resolves.toEqual({
            transcriptionId: '42',
            provider: 'bitrix-vibecode',
        });
        expect(store.startPipeline).not.toHaveBeenCalled();
        expect(store.finishPipeline).toHaveBeenCalledWith(
            '42',
            expect.objectContaining({
                status: 'done',
                text: 'Новый текст разговора',
                provider: 'bitrix-vibecode',
            }),
        );
    });

    it('после УСПЕШНОГО распознавания действующие классификация и разбор получают superseded (замещённые и прочие записи не трогаются)', async () => {
        const { useCase, aiService, order } = makeDeps({
            existing: DONE_ROW,
            records: ACTIVE_RECORDS,
        });
        await useCase.executeTranscribe(RETRANSCRIBE);
        expect(aiService.findByTranscriptionIds).toHaveBeenCalledWith(['42']);
        expect(aiService.update).toHaveBeenCalledTimes(2);
        expect(aiService.update).toHaveBeenCalledWith('1', {
            status: 'superseded',
        });
        expect(aiService.update).toHaveBeenCalledWith('2', {
            status: 'superseded',
        });
        // Сначала сохранён новый текст, потом замещены старые записи.
        expect(order).toEqual(['finish:done', 'supersede:1', 'supersede:2']);
    });
});
