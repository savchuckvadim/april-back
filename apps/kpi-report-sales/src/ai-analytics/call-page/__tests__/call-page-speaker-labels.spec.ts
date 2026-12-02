import { Logger, NotFoundException } from '@nestjs/common';
import {
    AiEntityDto,
    AiService,
    CallPageLinkService,
    TranscriptionStoreService,
    withoutSpeakerLabels,
    type TranscriptSegment,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { PbxAicallSmartService } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';
import { callViewReaderOf } from '../../call-view/__tests__/call-view.fixtures';
import { CallPageCallResolver } from '../call-page-call.resolver';
import { CallPageConversationService } from '../call-page-conversation.service';
import { CallPageManagerNameService } from '../call-page-manager-name.service';
import type { CallPageViewerResolver } from '../call-page-viewer.resolver';
import {
    CALL_PAGE_SPEAKER_LABELS_TTL_MS,
    CallPageSpeakerLabelsService,
} from '../call-page-speaker-labels.service';
import { CallPageUseCase } from '../call-page.use-case';
import {
    conversationHarness,
    mainCallOf,
} from './call-page-conversation.fixture';

/**
 * Подписи говорящих на странице звонка (R1): показываются, только пока на
 * портале включена разметка говорящих в момент просмотра. Выключена или не
 * читается — страница как раньше (говорящий неизвестен), даже если подписи
 * сохранены в расшифровке. Настройка читается с коротким кэшем.
 */

const DOMAIN = 'portal.bitrix24.ru';

const SEGMENTS: TranscriptSegment[] = [
    {
        startSec: 0,
        endSec: 4,
        speaker: 'manager',
        text: 'Добрый день, компания Апрель, удобно говорить?',
    },
    {
        startSec: 5,
        endSec: 8,
        speaker: 'client',
        text: 'Да, слушаю вас внимательно сейчас',
    },
];

const ROW: TranscriptionPipelineView = {
    id: '42',
    dedupKey: null,
    domain: DOMAIN,
    activityId: '777',
    callId: null,
    callStartedAt: new Date('2026-11-12T09:41:00.000Z'),
    provider: 'yandex',
    status: 'done',
    text: 'Добрый день. Слушаю вас.',
    segments: SEGMENTS,
    durationSec: '95',
    entityType: 'deal',
    entityId: '9041',
    userId: '15',
    createdAt: null,
    updatedAt: null,
};

/** Сервис настроек AI портала: запись с настройкой или сбой чтения. */
function settingsOf(enabled: boolean | null | Error) {
    return {
        getByDomain: jest.fn(() =>
            enabled instanceof Error
                ? Promise.reject(enabled)
                : Promise.resolve(
                      enabled === null
                          ? null
                          : { speakerLabelsEnabled: enabled },
                  ),
        ),
    };
}

const serviceOf = (settings: ReturnType<typeof settingsOf>) =>
    new CallPageSpeakerLabelsService(
        settings as unknown as PortalAiSettingsService,
    );

function buildPage(speakerLabels?: CallPageSpeakerLabelsService) {
    const records = [
        {
            id: '10',
            type: 'agent-analysis',
            status: 'done',
            report_item_id: null,
            user_result: { summary: 'Краткое содержание.', score: 7 },
        } as unknown as AiEntityDto,
    ];
    const transcriptions: Pick<TranscriptionStoreService, 'findPipelineById'> =
        {
            findPipelineById: jest.fn(() => Promise.resolve(ROW)),
        };

    return new CallPageUseCase(
        new CallPageCallResolver(
            {
                resolve: jest.fn(() =>
                    Promise.resolve({ transcriptionId: '42', records }),
                ),
            } as unknown as CallPageLinkService,
            transcriptions as TranscriptionStoreService,
        ),
        {
            nameOf: jest.fn(() => Promise.resolve('Иванова Ирина')),
        } as unknown as CallPageManagerNameService,
        {
            resolveInfo: jest.fn(() => Promise.reject(new NotFoundException())),
        } as unknown as PbxAicallSmartService,
        new CallPageConversationService(
            transcriptions as TranscriptionStoreService,
            { findByTranscriptionIds: jest.fn() } as unknown as AiService,
        ),
        callViewReaderOf(),
        {
            isLeader: jest.fn(() => Promise.resolve(false)),
        } as unknown as CallPageViewerResolver,
        speakerLabels,
    );
}

describe('CallPageSpeakerLabelsService', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    it('включена — true; выключена, не задана или не читается — false', async () => {
        await expect(serviceOf(settingsOf(true)).enabled(DOMAIN)).resolves.toBe(
            true,
        );
        await expect(
            serviceOf(settingsOf(false)).enabled(DOMAIN),
        ).resolves.toBe(false);
        await expect(serviceOf(settingsOf(null)).enabled(DOMAIN)).resolves.toBe(
            false,
        );
        await expect(
            serviceOf(settingsOf(new Error('база недоступна'))).enabled(DOMAIN),
        ).resolves.toBe(false);
    });

    it('настройка держится в кэше: в пределах срока база не читается повторно', async () => {
        const settings = settingsOf(true);
        const service = serviceOf(settings);
        const now = jest.spyOn(Date, 'now').mockReturnValue(1_000);

        await service.enabled(DOMAIN);
        await service.enabled(DOMAIN);
        expect(settings.getByDomain).toHaveBeenCalledTimes(1);

        now.mockReturnValue(1_000 + CALL_PAGE_SPEAKER_LABELS_TTL_MS + 1);
        await service.enabled(DOMAIN);
        expect(settings.getByDomain).toHaveBeenCalledTimes(2);
    });

    it('вид строки: выключена — подписи сняты, включена — строка как есть', async () => {
        const off = await serviceOf(settingsOf(false)).viewOf(DOMAIN);
        const on = await serviceOf(settingsOf(true)).viewOf(DOMAIN);

        expect(off(ROW).segments?.map(segment => segment.speaker)).toEqual([
            'unknown',
            'unknown',
        ]);
        expect(on(ROW)).toBe(ROW);
    });
});

describe('CallPageUseCase: подписи говорящих на странице', () => {
    beforeEach(() => {
        jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => jest.restoreAllMocks());

    const speakersOf = async (speakerLabels?: CallPageSpeakerLabelsService) =>
        (await buildPage(speakerLabels).load('token')).transcript.map(
            segment => segment.speaker,
        );

    it('разметка включена на портале — реплики с говорящим', async () => {
        await expect(speakersOf(serviceOf(settingsOf(true)))).resolves.toEqual([
            'manager',
            'client',
        ]);
    });

    it('разметка выключена, хотя подписи сохранены — как сейчас на проде: говорящий неизвестен', async () => {
        await expect(speakersOf(serviceOf(settingsOf(false)))).resolves.toEqual(
            [null, null],
        );
    });

    it('настройка не читается — тоже без говорящего', async () => {
        await expect(
            speakersOf(serviceOf(settingsOf(new Error('нет связи')))),
        ).resolves.toEqual([null, null]);
    });

    it('сервис не подключён — без говорящего', async () => {
        await expect(speakersOf()).resolves.toEqual([null, null]);
    });
});

describe('CallPageConversationService.resolve: склеенный разговор', () => {
    it('вид без подписей — ни у сегментов склейки, ни в её тексте подписей нет', async () => {
        const { service } = conversationHarness();

        const { source } = await service.resolve(
            mainCallOf(),
            withoutSpeakerLabels,
        );

        expect(source.conversation).toBeDefined();
        expect(
            source.segments?.every(segment => segment.speaker === 'unknown'),
        ).toBe(true);
        expect(source.text).not.toMatch(/Менеджер|Клиент/);
    });

    it('без вида — записи как в базе, с сохранёнными подписями', async () => {
        const { service } = conversationHarness();

        const { source } = await service.resolve(mainCallOf());

        expect(
            source.segments?.some(segment => segment.speaker === 'manager'),
        ).toBe(true);
    });
});
