import { NotFoundException } from '@nestjs/common';
import {
    AiEntityDto,
    AiService,
    CallPageLinkService,
    TranscriptionStoreService,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { PbxAicallSmartService } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import {
    CALL_VIEW_DEFAULTS,
    type CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import { callViewReaderOf } from '../../call-view/__tests__/call-view.fixtures';
import { CallPageCallResolver } from '../call-page-call.resolver';
import { CallPageConversationService } from '../call-page-conversation.service';
import { CallPageManagerNameService } from '../call-page-manager-name.service';
import type { CallPageViewerResolver } from '../call-page-viewer.resolver';
import { CALL_PAGE_MESSAGES } from '../call-page.const';
import { CallPageUseCase, crmEntityUrl } from '../call-page.use-case';

const DOMAIN = 'portal.bitrix24.ru';

const rowOf = (
    fields: Partial<TranscriptionPipelineView> = {},
): TranscriptionPipelineView => ({
    id: '42',
    dedupKey: null,
    domain: DOMAIN,
    activityId: '777',
    callId: null,
    callStartedAt: new Date('2026-11-12T09:41:00.000Z'),
    provider: 'yandex',
    status: 'done',
    text: 'Добрый день. Слушаю вас.',
    segments: null,
    durationSec: '95',
    entityType: 'deal',
    entityId: '9041',
    userId: '15',
    createdAt: null,
    updatedAt: null,
    ...fields,
});

const record = (fields: Partial<AiEntityDto>): AiEntityDto =>
    fields as AiEntityDto;

interface Setup {
    records?: AiEntityDto[] | null;
    row?: TranscriptionPipelineView | null;
    /** Вид разбора портала; по умолчанию — прежний вид. */
    callView?: CallViewSettings;
    /** Что ответит проверка личного ключа руководителя. */
    viewerIsLeader?: boolean;
}

/** Разбор с оценками и рекомендациями — видно, что скрывает вид разбора. */
const FULL_RESULT = {
    summary: 'Краткое содержание.',
    score: 7,
    weightedScore: 64,
    coachingPriority: 'urgent',
    recommendations: ['Выяснять причину возражения.'],
    employeeRecommendations: 'Потренировать работу с ценой.',
};

function build(setup: Setup = {}) {
    const records =
        setup.records === undefined
            ? [
                  record({
                      id: '10',
                      type: 'agent-analysis',
                      status: 'done',
                      report_item_id: '512',
                      user_result: FULL_RESULT,
                  }),
              ]
            : setup.records;
    const links: Pick<CallPageLinkService, 'resolve'> = {
        resolve: jest.fn(() =>
            Promise.resolve(
                records === null ? null : { transcriptionId: '42', records },
            ),
        ),
    };
    const row = setup.row === undefined ? rowOf() : setup.row;
    const transcriptions: Pick<TranscriptionStoreService, 'findPipelineById'> =
        {
            findPipelineById: jest.fn(() =>
                row === null
                    ? Promise.reject(
                          new NotFoundException('Transcription not found'),
                      )
                    : Promise.resolve(row),
            ),
        };
    const managers: Pick<CallPageManagerNameService, 'nameOf'> = {
        nameOf: jest.fn(() => Promise.resolve('Иванова Ирина')),
    };
    const smart: Pick<PbxAicallSmartService, 'resolveInfo'> = {
        resolveInfo: jest.fn(() =>
            Promise.resolve({ entityTypeId: 1040 } as Awaited<
                ReturnType<PbxAicallSmartService['resolveInfo']>
            >),
        ),
    };
    const viewer = {
        isLeader: jest.fn(() => Promise.resolve(setup.viewerIsLeader === true)),
    };
    const useCase = new CallPageUseCase(
        new CallPageCallResolver(
            links as CallPageLinkService,
            transcriptions as TranscriptionStoreService,
        ),
        managers as CallPageManagerNameService,
        smart as PbxAicallSmartService,
        new CallPageConversationService(
            transcriptions as TranscriptionStoreService,
            { findByTranscriptionIds: jest.fn() } as unknown as AiService,
        ),
        callViewReaderOf(setup.callView ?? CALL_VIEW_DEFAULTS),
        viewer as unknown as CallPageViewerResolver,
    );
    return { useCase, managers, viewer };
}

describe('CallPageUseCase', () => {
    it('по верной ссылке отдаёт карточку звонка со ссылками в портал', async () => {
        const { useCase, managers } = build();
        const page = await useCase.load('token');
        expect(page.summary).toBe('Краткое содержание.');
        expect(page.score.score).toBe(7);
        expect(page.call).toMatchObject({
            managerName: 'Иванова Ирина',
            durationSec: 95,
            hasAudio: true,
            smartUrl: `https://${DOMAIN}/crm/type/1040/details/512/`,
            crmUrl: `https://${DOMAIN}/crm/deal/details/9041/`,
        });
        expect(managers.nameOf).toHaveBeenCalledWith(DOMAIN, '15');
    });

    it('ссылка не прошла проверку — «ссылка недействительна»', async () => {
        const { useCase } = build({ records: null });
        await expect(useCase.load('token')).rejects.toThrow(
            new NotFoundException(CALL_PAGE_MESSAGES.invalidLink),
        );
    });

    it('строки расшифровки нет — тот же ответ, что и на неверную ссылку', async () => {
        const { useCase } = build({ row: null });
        await expect(useCase.load('token')).rejects.toThrow(
            CALL_PAGE_MESSAGES.invalidLink,
        );
    });

    it('у звонка нет действующего разбора — «разбора ещё нет»', async () => {
        const superseded = build({
            records: [
                record({
                    id: '10',
                    type: 'agent-analysis',
                    status: 'superseded',
                    user_result: { summary: 'Старый разбор.' },
                }),
            ],
        });
        await expect(superseded.useCase.load('token')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAnalysis,
        );
        const empty = build({ records: [] });
        await expect(empty.useCase.load('token')).rejects.toThrow(
            CALL_PAGE_MESSAGES.noAnalysis,
        );
    });

    it('после переразбора показывается новый разбор, не замещённый', async () => {
        const { useCase } = build({
            records: [
                record({
                    id: '10',
                    type: 'agent-analysis',
                    status: 'superseded',
                    user_result: { summary: 'Старый.' },
                }),
                record({
                    id: '11',
                    type: 'agent-analysis',
                    status: 'done',
                    user_result: { summary: 'Новый.' },
                }),
            ],
        });
        const page = await useCase.load('token');
        expect(page.summary).toBe('Новый.');
        expect(page.call.smartUrl).toBeNull();
    });

    it('звонок без дела — записи нет; без привязки — ссылки на CRM нет', async () => {
        const { useCase } = build({
            row: rowOf({ activityId: null, entityType: null, entityId: null }),
        });
        const page = await useCase.load('token');
        expect(page.call.hasAudio).toBe(false);
        expect(page.call.crmUrl).toBeNull();
    });

    it('ссылка на CRM: сделка и лид; чужой тип или номер — нет', () => {
        expect(crmEntityUrl(DOMAIN, 'deal', '5')).toBe(
            `https://${DOMAIN}/crm/deal/details/5/`,
        );
        expect(crmEntityUrl(DOMAIN, 'LEAD', '7')).toBe(
            `https://${DOMAIN}/crm/lead/details/7/`,
        );
        expect(crmEntityUrl(DOMAIN, 'smart', '7')).toBeNull();
        expect(crmEntityUrl(DOMAIN, 'deal', 'abc')).toBeNull();
        expect(crmEntityUrl(DOMAIN, null, null)).toBeNull();
    });
});

describe('CallPageUseCase: вид разбора портала', () => {
    it('по умолчанию — карточка как была, в view прежний вид, роль зрителя не нужна', async () => {
        const { useCase, viewer } = build();

        const page = await useCase.load('token');

        expect(page.view).toEqual({
            ...CALL_VIEW_DEFAULTS,
            recommendationsShown: true,
        });
        expect(page.score).toMatchObject({ score: 7, weightedScore: 64 });
        expect(page.recommendations).toEqual(['Выяснять причину возражения.']);
        expect(page.employeeRecommendations).toBe(
            'Потренировать работу с ценой.',
        );
        expect(page.score.coachingTitle).not.toBeNull();
        expect(viewer.isLeader).not.toHaveBeenCalled();
    });

    it('оценки скрыты — в карточке нет оценок', async () => {
        const { useCase } = build({
            callView: { ...CALL_VIEW_DEFAULTS, hideScores: true },
        });

        const page = await useCase.load('token');

        expect(page.score).toMatchObject({ score: null, weightedScore: null });
        expect(page.view.hideScores).toBe(true);
    });

    it('«только руководителям», страница по обычной ссылке — без рекомендаций', async () => {
        const { useCase, viewer } = build({
            callView: { ...CALL_VIEW_DEFAULTS, recommendations: 'leaders' },
        });

        const page = await useCase.load('token');

        expect(viewer.isLeader).toHaveBeenCalledWith(
            DOMAIN,
            'token',
            undefined,
        );
        expect(page.recommendations).toEqual([]);
        expect(page.employeeRecommendations).toBeNull();
        expect(page.score.coachingTitle).toBeNull();
        expect(page.view.recommendationsShown).toBe(false);
    });

    it('«только руководителям», руководитель по личному ключу — рекомендации есть', async () => {
        const { useCase, viewer } = build({
            callView: { ...CALL_VIEW_DEFAULTS, recommendations: 'leaders' },
            viewerIsLeader: true,
        });

        const page = await useCase.load('token', 'lead-key');

        expect(viewer.isLeader).toHaveBeenCalledWith(
            DOMAIN,
            'token',
            'lead-key',
        );
        expect(page.recommendations).toEqual(['Выяснять причину возражения.']);
        expect(page.view.recommendationsShown).toBe(true);
    });

    it('«никому» — без рекомендаций даже руководителю, ключ не проверяется', async () => {
        const { useCase, viewer } = build({
            callView: { ...CALL_VIEW_DEFAULTS, recommendations: 'none' },
            viewerIsLeader: true,
        });

        const page = await useCase.load('token', 'lead-key');

        expect(viewer.isLeader).not.toHaveBeenCalled();
        expect(page.recommendations).toEqual([]);
        expect(page.view.recommendationsShown).toBe(false);
    });
});
