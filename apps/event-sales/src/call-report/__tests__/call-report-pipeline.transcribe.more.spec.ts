import { Logger } from '@nestjs/common';
import {
    isPortalStubTranscript,
    PortalStubTranscriptError,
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

describe('CallReportPipelineUseCase.executeTranscribe: повторное распознавание', () => {
    const RETRANSCRIBE = { ...PAYLOAD, retranscribe: true };
    const ACTIVE_RECORDS = [
        { id: '1', type: 'call-classify', status: 'done' },
        { id: '2', type: 'agent-analysis', status: 'done' },
        { id: '3', type: 'agent-analysis', status: 'superseded' },
        { id: '4', type: 'call-resume', status: 'done' },
    ];

    it('распознавание не удалось — старые записи и строка не тронуты, статус error не ставится', async () => {
        const { useCase, aiService, store } = makeDeps({
            existing: DONE_ROW,
            records: ACTIVE_RECORDS,
            routerError: new Error('Яндекс не ответил'),
        });
        await expect(useCase.executeTranscribe(RETRANSCRIBE)).rejects.toThrow(
            'Яндекс не ответил',
        );
        expect(store.finishPipeline).not.toHaveBeenCalled();
        expect(aiService.findByTranscriptionIds).not.toHaveBeenCalled();
        expect(aiService.update).not.toHaveBeenCalled();
    });

    it('снова заглушка — всё остаётся как было: ни текста, ни error, ни superseded', async () => {
        const { useCase, aiService, store } = makeDeps({
            existing: DONE_ROW,
            records: ACTIVE_RECORDS,
            routerText: STUB,
        });
        await expect(
            useCase.executeTranscribe(RETRANSCRIBE),
        ).rejects.toBeInstanceOf(PortalStubTranscriptError);
        expect(store.finishPipeline).not.toHaveBeenCalled();
        expect(aiService.update).not.toHaveBeenCalled();
    });

    it('у строки нет записей разбора — superseded не нужен, распознавание всё равно проходит', async () => {
        const { useCase, aiService } = makeDeps({
            existing: DONE_ROW,
            records: [],
        });
        await expect(
            useCase.executeTranscribe(RETRANSCRIBE),
        ).resolves.toBeDefined();
        expect(aiService.update).not.toHaveBeenCalled();
    });

    it('строки ещё нет — она заводится обычным путём', async () => {
        const { useCase, store } = makeDeps({ existing: null });
        await useCase.executeTranscribe(RETRANSCRIBE);
        expect(store.startPipeline).toHaveBeenCalledTimes(1);
    });
});

describe('CallReportPipelineUseCase.executeTranscribe: звонок не из сделки и не из лида', () => {
    const WITHOUT_CALLER = { ...PAYLOAD, callerUserId: undefined };

    it.each([
        ['company', 22],
        ['contact', 11],
    ] as const)(
        'строка расшифровки получает сущность «%s» и её номер',
        async (entityType, dealId) => {
            const { useCase, store } = makeDeps();
            await useCase.executeTranscribe({ ...PAYLOAD, entityType, dealId });
            expect(store.startPipeline).toHaveBeenCalledWith(
                expect.objectContaining({
                    entityType,
                    entityId: String(dealId),
                    dedupKey: DEDUP,
                }),
            );
        },
    );

    it('«нет сущности»: в строку не пишется ни тип, ни номер', async () => {
        const { useCase, store } = makeDeps();
        await useCase.executeTranscribe({
            ...PAYLOAD,
            entityType: 'none',
            dealId: 0,
        });
        const input = (
            store.startPipeline.mock.calls as unknown[][]
        )[0][0] as Record<string, unknown>;
        expect(input).not.toHaveProperty('entityType');
        expect(input).not.toHaveProperty('entityId');
    });

    it('сделка и старые задания без типа — как раньше: «deal» и номер', async () => {
        const { useCase, store } = makeDeps();
        await useCase.executeTranscribe(PAYLOAD);
        expect(store.startPipeline).toHaveBeenCalledWith(
            expect.objectContaining({ entityType: 'deal', entityId: '555' }),
        );
    });

    it('кто звонил не известен: у компании «ответственного сделки» нет — запрос к Битриксу не делается, предупреждения нет', async () => {
        const warn = jest
            .spyOn(Logger.prototype, 'warn')
            .mockImplementation(() => undefined);
        const { useCase, store } = makeDeps();
        await useCase.executeTranscribe({
            ...WITHOUT_CALLER,
            entityType: 'company',
            dealId: 22,
        });
        expect(store.finishPipeline).toHaveBeenCalledWith(
            '77',
            expect.objectContaining({ status: 'done', userId: undefined }),
        );
        expect(warn).not.toHaveBeenCalledWith(
            expect.stringContaining('Ответственный'),
        );
        warn.mockRestore();
    });
});
