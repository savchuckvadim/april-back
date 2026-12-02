import type {
    AiEntityDto,
    CallPageLinkService,
    TranscriptionStoreService,
} from '@lib/call-lib';
import type { PbxAicallSmartService } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { callViewReaderOf } from '../../call-view/__tests__/call-view.fixtures';
import { CallPageCallResolver } from '../call-page-call.resolver';
import type { CallPageManagerNameService } from '../call-page-manager-name.service';
import type { CallPageViewerResolver } from '../call-page-viewer.resolver';
import { CallPageUseCase } from '../call-page.use-case';
import {
    conversationHarness,
    EARLY_ID,
    mainAnalysis,
    MAIN_ID,
    markerOf,
    supersededAnalysis,
    type ConversationHarnessOptions,
} from './call-page-conversation.fixture';

/** Разбор главной: места из первой и второй записи, время — на общей оси. */
export const ANALYSIS_EXTRA = {
    objections: [
        {
            objection: 'Дорого',
            category: 'price',
            handled: false,
            quote: 'Нет, спасибо, это дорого для нас',
            startSec: 7,
        },
    ],
    prices: [
        {
            amount: 120000,
            quote: 'скидку десять процентов',
            startSec: 101,
        },
    ],
    nextStep: { set: true, description: 'Выслать КП', startSec: 110 },
};

export interface PageSetup extends ConversationHarnessOptions {
    /** Какая ссылка открыта и её записи `ais`. */
    link: { transcriptionId: string; records: AiEntityDto[] };
}

export function build(setup: PageSetup) {
    const harness = conversationHarness(setup);
    const links: Pick<CallPageLinkService, 'resolve'> = {
        resolve: jest.fn(() => Promise.resolve(setup.link)),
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
    const useCase = new CallPageUseCase(
        new CallPageCallResolver(
            links as CallPageLinkService,
            {
                findPipelineById: harness.findPipelineById,
            } as unknown as TranscriptionStoreService,
        ),
        managers as CallPageManagerNameService,
        smart as PbxAicallSmartService,
        harness.service,
        callViewReaderOf(),
        {
            isLeader: jest.fn(() => Promise.resolve(false)),
        } as unknown as CallPageViewerResolver,
    );

    return { useCase, managers, ...harness };
}

export const mainLink = (extra: Record<string, unknown> = ANALYSIS_EXTRA) => ({
    link: {
        transcriptionId: MAIN_ID,
        records: [mainAnalysis(extra)],
    },
    ais: { [MAIN_ID]: [mainAnalysis(extra)] },
});

export const earlyLink = (extra: Record<string, unknown> = ANALYSIS_EXTRA) => ({
    link: {
        transcriptionId: EARLY_ID,
        records: [markerOf(), supersededAnalysis()],
    },
    ais: { [MAIN_ID]: [mainAnalysis(extra)] },
});
