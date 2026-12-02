import { Logger, NotFoundException } from '@nestjs/common';
import type {
    AiEntityDto,
    CallPageLeadPayload,
    CallPageLeadService,
    CallPageLinkService,
    TranscriptionStoreService,
} from '@lib/call-lib';
import type { AiAnalyticsCacheService } from '../../cache/ai-analytics-cache.service';
import { callViewReaderOf } from '../../call-view/__tests__/call-view.fixtures';
import type { RequesterAccess } from '../../domain/access/perimeter.util';
import type { RequesterAccessService } from '../../domain/access/requester-access.service';
import type { AiAnalyticsCallReviewStore } from '../../store/ai-analytics-call-review.store';
import { CallPageCallResolver } from '../call-page-call.resolver';
import { CallPageLeadAccess } from '../call-page-lead.access';
import { CallPageLeadUseCase } from '../call-page-lead.use-case';
import type { CallPageManagerNameService } from '../call-page-manager-name.service';
import { CALL_PAGE_MESSAGES } from '../call-page.const';
import type { CallReviewRateLimiter } from '../call-review-rate-limit';
import type { CallPageLeadReviewRequestDto } from '../dto/call-page-lead.dto';
import {
    conversationHarness,
    DOMAIN,
    EARLY_ID,
    earlyRow,
    mainAnalysis,
    MAIN_ID,
    markerOf,
    rowOf,
    supersededAnalysis,
    type ConversationHarnessOptions,
} from './call-page-conversation.fixture';

const LEAD: CallPageLeadPayload = {
    v: 1,
    d: DOMAIN,
    u: '10',
    r: 'leader',
    t: EARLY_ID,
    e: 1_790_000_000,
};

const LEADER: RequesterAccess = { role: 'op', visibleManagerIds: ['15'] };

const REVIEW: CallPageLeadReviewRequestDto = {
    agree: false,
    leaderScore: 4,
    items: [],
    comment: 'Оценка завышена',
};

function build(
    transcriptionId: string,
    records: AiEntityDto[],
    options: ConversationHarnessOptions = {},
) {
    const harness = conversationHarness(options);
    const resolver = new CallPageCallResolver(
        {
            resolve: jest.fn(() =>
                Promise.resolve({ transcriptionId, records }),
            ),
        } as unknown as CallPageLinkService,
        {
            findPipelineById: harness.findPipelineById,
        } as unknown as TranscriptionStoreService,
    );
    const leads = {
        verify: jest.fn(() => ({ status: 'ok' as const, payload: LEAD })),
    };
    const access = new CallPageLeadAccess(
        leads as unknown as CallPageLeadService,
        resolver,
        harness.service,
    );
    const store = {
        listForCall: jest.fn(() => Promise.resolve([])),
        save: jest.fn(() => Promise.resolve({ id: 'new', replacedIds: [] })),
    };
    const useCase = new CallPageLeadUseCase(
        access,
        {
            resolve: jest.fn(() => Promise.resolve(LEADER)),
        } as unknown as RequesterAccessService,
        store as unknown as AiAnalyticsCallReviewStore,
        {
            nameOf: jest.fn(() => Promise.resolve('Петров Пётр')),
        } as unknown as CallPageManagerNameService,
        {
            tryConsume: jest.fn(() => Promise.resolve(true)),
        } as unknown as CallReviewRateLimiter,
        {
            resetByPattern: jest.fn(() => Promise.resolve(1)),
        } as unknown as AiAnalyticsCacheService,
        callViewReaderOf(),
    );

    return { access, useCase, store, ...harness };
}

const earlyRecords = () => [markerOf(), supersededAnalysis()];

describe('Страница руководителя: разговор из нескольких записей', () => {
    let warn: jest.SpyInstance;

    beforeEach(() => {
        warn = jest.spyOn(Logger.prototype, 'warn').mockImplementation();
    });
    afterEach(() => warn.mockRestore());

    it('ключ к ранней записи открывает главную: разбор и отзывы — у неё', async () => {
        const { access } = build(EARLY_ID, earlyRecords());

        const context = await access.open('call', 'lead');

        expect(context.call.row.id).toBe(MAIN_ID);
        expect(context.call.records).toEqual([mainAnalysis()]);
        expect(context.lead).toEqual(LEAD);
    });

    it('просмотр отзывов читает отзывы главной записи', async () => {
        const { useCase, store } = build(EARLY_ID, earlyRecords());

        const view = await useCase.view('call', 'lead');

        expect(view.viewer.canReview).toBe(true);
        expect(store.listForCall).toHaveBeenCalledWith(DOMAIN, MAIN_ID);
    });

    it('отзыв по ранней записи сохраняется на главную и её разбор', async () => {
        const { useCase, store } = build(EARLY_ID, earlyRecords());

        await useCase.save('call', 'lead', REVIEW);

        expect(store.save).toHaveBeenCalledWith(
            expect.objectContaining({
                domain: DOMAIN,
                transcriptionId: MAIN_ID,
                managerId: '15',
                review: expect.objectContaining<{ analysisId: string }>({
                    analysisId: '900',
                }) as unknown,
            }),
        );
    });

    it('главная ранней записи негодна — как раньше: «разбора ещё нет»', async () => {
        const { useCase, store } = build(EARLY_ID, earlyRecords(), {
            rows: { [EARLY_ID]: earlyRow() },
        });

        await expect(useCase.save('call', 'lead', REVIEW)).rejects.toThrow(
            new NotFoundException(CALL_PAGE_MESSAGES.noAnalysis),
        );
        expect(store.save).not.toHaveBeenCalled();
    });

    it('обычный звонок: тот же звонок, лишних чтений нет', async () => {
        const { access, findByTranscriptionIds } = build(
            MAIN_ID,
            [mainAnalysis({}, null)],
            { rows: { [MAIN_ID]: rowOf() } },
        );

        const context = await access.open('call', 'lead');

        expect(context.call.row.id).toBe(MAIN_ID);
        expect(findByTranscriptionIds).not.toHaveBeenCalled();
    });
});
