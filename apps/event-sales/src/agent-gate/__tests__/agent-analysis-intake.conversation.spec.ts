import { Logger } from '@nestjs/common';
import {
    stitchConversation,
    type ConversationBlock,
    type TranscriptSegment,
} from '@lib/call-lib';
import type { AgentCallAnalysisDto } from '../dto/agent-analysis-request.dto';
import { AgentAnalysisIntakeService } from '../services/agent-analysis-intake.service';
import { AgentSpeakerLabelsService } from '../services/agent-speaker-labels.service';

/**
 * Приём разбора при склейке записей: цитаты сверяются по сегментам и
 * длительности всего разговора (источник передан) либо по строке записи
 * (не передан — как раньше); запись, помеченная ранней, одиночный разбор не
 * получает; состав разговора из разбора доходит до user_result.
 */

const segmentsOf = (text: string): TranscriptSegment[] => [
    { startSec: 0, endSec: 20, speaker: 'manager', text },
    { startSec: 25, endSec: 50, speaker: 'client', text: 'Слушаю вас' },
];

const FIRST = segmentsOf('Добрый день, компания Гарант, меня зовут Ирина.');
const SECOND = segmentsOf('Хорошо, тогда в четверг созвонимся по решению.');

/** Склейка двух записей по 60 секунд: вторая начинается с 60-й секунды общей оси. */
const STITCHED = stitchConversation([
    {
        transcriptionId: 1,
        activityId: '501',
        startedAt: null,
        durationSec: 60,
        segments: FIRST,
        text: 'Добрый день, компания Гарант, меня зовут Ирина.',
    },
    {
        transcriptionId: 2,
        activityId: '502',
        startedAt: null,
        durationSec: 60,
        segments: SECOND,
        text: 'Хорошо, тогда в четверг созвонимся по решению.',
    },
]);

/** Главная запись: её собственные сегменты и длительность — только вторая запись. */
const ROW = {
    id: '2',
    domain: 'test.bitrix24.ru',
    activityId: '502',
    callStartedAt: new Date('2026-11-20T10:02:00Z'),
    text: 'Хорошо, тогда в четверг созвонимся по решению.',
    segments: SECOND,
    durationSec: '60',
    entityType: 'deal',
    entityId: '9001',
    userId: '17',
};

/** Цитата из ПЕРВОЙ записи, секунда на общей оси (у первой записи она совпадает с её собственной). */
const DTO = (extra: Record<string, unknown> = {}): AgentCallAnalysisDto =>
    ({
        callType: 'presentation',
        summary: 'итог',
        needItems: [
            {
                need: 'Первая запись',
                quote: 'Добрый день, компания Гарант, меня зовут Ирина.',
                startSec: 5,
            },
        ],
        ...extra,
    }) as unknown as AgentCallAnalysisDto;

const makeService = (
    records: unknown[] = [],
    speakerLabels?: AgentSpeakerLabelsService,
) => {
    const aiService = {
        create: jest.fn().mockResolvedValue({ id: '18' }),
        update: jest.fn().mockResolvedValue({ id: '18' }),
        findByTranscriptionIds: jest.fn().mockResolvedValue(records),
    };
    const smartResolver = { resolve: jest.fn().mockResolvedValue(null) };
    const service = new AgentAnalysisIntakeService(
        { findPipelineById: jest.fn().mockResolvedValue(ROW) } as never,
        aiService as never,
        { init: jest.fn() } as never,
        smartResolver as never,
        {} as never,
        {} as never,
        {} as never,
        { urlFor: jest.fn().mockResolvedValue(null) } as never,
        speakerLabels,
    );

    return { service, aiService, smartResolver };
};

/** Разбор, как его записал приём (user_result созданной записи ais). */
const savedResult = (aiService: { create: jest.Mock }) =>
    (
        (aiService.create.mock.calls[0] as unknown[])[0] as {
            user_result: Record<string, unknown>;
        }
    ).user_result;

describe('AgentAnalysisIntakeService: склейка записей', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('источник передан: цитата из первой записи сверяется по склеенным сегментам, секунда — реплики на общей оси', async () => {
        const { service, aiService } = makeService();

        await service.intake('2', 'call-report-analyzer', DTO(), null, {
            segments: STITCHED.segments,
            durationSec: STITCHED.durationSec,
        });

        expect(savedResult(aiService).needItems).toEqual([
            {
                need: 'Первая запись',
                quote: 'Добрый день, компания Гарант, меня зовут Ирина.',
                startSec: 0,
            },
        ]);
    });

    it('источник не передан: та же цитата сверяется по строке записи и не находится — секунда снимается', async () => {
        const { service, aiService } = makeService();

        await service.intake('2', 'call-report-analyzer', DTO());

        expect(savedResult(aiService).needItems).toEqual([
            {
                need: 'Первая запись',
                quote: 'Добрый день, компания Гарант, меня зовут Ирина.',
                startSec: null,
            },
        ]);
    });

    it('цитата из второй записи привязывается к секунде общей оси (60 + свои 0), а не к секунде внутри записи', async () => {
        const dto = DTO({
            needItems: [
                {
                    need: 'Вторая запись',
                    quote: 'Хорошо, тогда в четверг созвонимся по решению.',
                    startSec: 62,
                },
            ],
        });
        const withSource = makeService();
        const withoutSource = makeService();

        await withSource.service.intake(
            '2',
            'call-report-analyzer',
            dto,
            null,
            {
                segments: STITCHED.segments,
                durationSec: STITCHED.durationSec,
            },
        );
        await withoutSource.service.intake('2', 'call-report-analyzer', dto);

        const startOf = (aiService: { create: jest.Mock }) =>
            (
                savedResult(aiService).needItems as {
                    startSec: number | null;
                }[]
            )[0].startSec;
        expect(startOf(withSource.aiService)).toBe(60);
        expect(startOf(withoutSource.aiService)).toBe(0);
    });

    it('секунда второй записи на общей оси (выше длительности самой записи) проходит только с источником', async () => {
        const dto = DTO({
            needItems: [{ need: 'Вторая запись', quote: null, startSec: 100 }],
        });
        const withSource = makeService();
        const withoutSource = makeService();

        await withSource.service.intake(
            '2',
            'call-report-analyzer',
            dto,
            null,
            {
                segments: STITCHED.segments,
                durationSec: STITCHED.durationSec,
            },
        );
        await withoutSource.service.intake('2', 'call-report-analyzer', dto);

        // Без цитаты секунду проверить нечем: сверяется только длительность.
        expect(
            (
                savedResult(withSource.aiService).needItems as {
                    startSec: number | null;
                }[]
            )[0].startSec,
        ).toBe(100);
        expect(
            (
                savedResult(withoutSource.aiService).needItems as {
                    startSec: number | null;
                }[]
            )[0].startSec,
        ).toBeNull();
    });

    it('состав разговора из разбора доходит до user_result.conversation', async () => {
        const { service, aiService } = makeService();
        const conversation: ConversationBlock = {
            records: STITCHED.records,
        };

        await service.intake(
            '2',
            'call-report-analyzer',
            DTO({ conversation }),
            null,
            { segments: STITCHED.segments, durationSec: STITCHED.durationSec },
        );

        expect(savedResult(aiService).conversation).toEqual({
            records: STITCHED.records,
        });
    });

    it('запись помечена ранней: одиночный разбор не записывается, карточка не создаётся', async () => {
        const { service, aiService, smartResolver } = makeService([
            {
                id: '20',
                type: 'conversation-record',
                status: 'done',
                transcription_id: '2',
                user_result: { mainTranscriptionId: 3, order: 1 },
            },
        ]);

        const result = await service.intake('2', 'call-report-analyzer', DTO());

        expect(result).toEqual({
            aiId: '20',
            smartItemId: null,
            smartInstalled: false,
        });
        expect(aiService.create).not.toHaveBeenCalled();
        expect(aiService.update).not.toHaveBeenCalled();
        expect(smartResolver.resolve).not.toHaveBeenCalled();
    });

    it('замещённая пометка записи не мешает: разбор записывается', async () => {
        const { service, aiService } = makeService([
            {
                id: '20',
                type: 'conversation-record',
                status: 'superseded',
                transcription_id: '2',
                user_result: { mainTranscriptionId: 3, order: 1 },
            },
        ]);

        await service.intake('2', 'call-report-analyzer', DTO());

        expect(aiService.create).toHaveBeenCalledTimes(1);
    });
});

describe('AgentAnalysisIntakeService: метка подписей говорящих без склейки (T4a)', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'log').mockImplementation();
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    /** Приём с подписями говорящих по настройке портала (строка ROW размечена). */
    const withSetting = (enabled: boolean) => {
        const portalAiSettings = {
            getByDomain: jest
                .fn()
                .mockResolvedValue({ speakerLabelsEnabled: enabled }),
        };
        const env = makeService(
            [],
            new AgentSpeakerLabelsService(portalAiSettings as never),
        );

        return { ...env, portalAiSettings };
    };

    const markOf = (aiService: { create: jest.Mock }): unknown =>
        (savedResult(aiService).extra as Record<string, unknown> | undefined)
            ?.speakerLabels;

    it('разметка выключена — агент видел расшифровку без подписей, метки нет', async () => {
        const { service, aiService } = withSetting(false);

        await service.intake('2', 'external-agent', DTO());

        expect(markOf(aiService)).toBeUndefined();
    });

    it('разметка включена — агент видел подписи, метка есть', async () => {
        const { service, aiService } = withSetting(true);

        await service.intake('2', 'external-agent', DTO());

        expect(markOf(aiService)).toBe(true);
    });

    it('источник передан — настройки не читаются, метка по сегментам источника', async () => {
        const { service, portalAiSettings } = withSetting(false);

        await service.intake('2', 'call-report-analyzer', DTO(), null, {
            segments: STITCHED.segments,
            durationSec: STITCHED.durationSec,
        });

        expect(portalAiSettings.getByDomain).not.toHaveBeenCalled();
    });
});
