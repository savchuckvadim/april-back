import type { CallPageLeadService, CallPageLinkService } from '@lib/call-lib';
import {
    CALL_VIEW_DEFAULTS,
    type CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import { DEFAULT_VIEW } from '../../../portal-view/__tests__/portal-view.fixtures';
import type { PortalViewReader } from '../../../portal-view/portal-view.reader';
import type { PortalViewState } from '../../../portal-view/portal-view.types';
import type { RequesterAccess } from '../../domain/access/perimeter.util';
import type { AnalysisRulesLoader } from '../../domain/loaders/analysis-rules.loader';
import type { CallClientTitlesService } from '../call-client-titles.service';
import type { CallListIndexLoader } from '../calls-list-index.loader';
import type { CallListPointsProvider } from '../calls-list-points.provider';
import { CallsListUseCase } from '../calls-list.use-case';
import type { CallListIndex, CallListPointsView } from '../calls-list.types';
import type { CallsListRequestDto } from '../dto/calls-list-request.dto';
import {
    indexOf,
    pointDefOf,
    pointsOf,
    reviewOf,
    rowOf,
} from './calls-list.fixtures';

export const DOMAIN = 'gsr.bitrix24.ru';
export const POINT_CODES = ['pres.a', 'pres.b'];

/** Методика портала: основной пункт pres.a (презентация) и обычный pres.b. */
export const PORTAL_POINTS: CallListPointsView = {
    methodology: { code: 'polyansky', title: 'Методика Полянского' },
    defs: [
        pointDefOf('pres.a', {
            label: 'Спирали презентации',
            callTypes: ['presentation'],
            main: true,
        }),
        pointDefOf('pres.b', { callTypes: ['presentation', 'demo'] }),
    ],
};

export const LEADER: RequesterAccess = {
    role: 'op',
    visibleManagerIds: ['447', '10'],
};
export const SUPER: RequesterAccess = {
    role: 'cup',
    visibleManagerIds: null,
    isSuperUser: true,
};
export const MANAGER: RequesterAccess = {
    role: 'manager',
    visibleManagerIds: ['447'],
};

export const dtoOf = (
    fields: Partial<CallsListRequestDto> = {},
): CallsListRequestDto =>
    ({
        domain: DOMAIN,
        requesterUserId: '10',
        from: '2026-11-01',
        to: '2026-11-19',
        ...fields,
    }) as CallsListRequestDto;

/** «Вид отчёта» портала в объёме, нужном списку. */
export interface HarnessPortalView {
    /** Основные бейджи из настроек портала; пусто — портал не выбирал. */
    badgesMain?: string[];
    /** Вид разбора портала; по умолчанию — прежний вид. */
    callView?: CallViewSettings;
    /** Настройки не прочитались. */
    error?: Error;
    /** Своя выборка периода вместо стандартной. */
    index?: CallListIndex;
    /**
     * Правила разбора портала. Не заданы — загрузчик правил в сценарий не
     * передаётся (как до появления правил).
     */
    analysisRules?: readonly PortalAnalysisRuleCode[];
}

/** Стандартная выборка: три звонка менеджера 447 и один — 512. */
function defaultIndex(): CallListIndex {
    return indexOf(
        [
            rowOf('1', {
                managerId: '447',
                startedAt: '2026-11-03T08:00:00Z',
                badges: ['step_missing'],
                points: pointsOf(POINT_CODES, { 'pres.a': 'missed' }),
            }),
            rowOf('2', { managerId: '512', startedAt: '2026-11-04T08:00:00Z' }),
            rowOf('3', {
                managerId: '447',
                startedAt: '2026-11-05T08:00:00Z',
                badges: ['step_missing', 'signal'],
                points: pointsOf(POINT_CODES, { 'pres.a': 'done' }),
            }),
            rowOf('4', {
                managerId: '447',
                startedAt: '2026-11-06T08:00:00Z',
                points: pointsOf(POINT_CODES, {
                    'pres.a': 'missed',
                    'pres.b': 'done',
                }),
            }),
        ],
        { '3': [reviewOf('10', { agree: false, leaderScore: 3 })] },
        { '447': 'Иванова Мария' },
        POINT_CODES,
    );
}

export function harness(
    portalPoints: CallListPointsView = PORTAL_POINTS,
    portal: HarnessPortalView = {},
) {
    const index = portal.index ?? defaultIndex();
    const loader = { load: jest.fn(() => Promise.resolve(index)) };
    const clients = {
        titlesFor: jest.fn((_d: string, ids: readonly string[]) =>
            Promise.resolve(new Map(ids.map(id => [id, `Клиент ${id}`]))),
        ),
    };
    const links = {
        urlsFor: jest.fn((_d: string, ids: readonly string[]) =>
            Promise.resolve(
                new Map(ids.map(id => [id, `https://site/call/${id}`])),
            ),
        ),
    };
    const leads = {
        urlsFor: jest.fn(
            (
                _d: string,
                ids: readonly string[],
                viewer: { userId: string; role: string },
            ) =>
                Promise.resolve(
                    new Map(
                        ids.map(id => [
                            id,
                            `https://site/call/${id}/lead/${viewer.role}-${viewer.userId}`,
                        ]),
                    ),
                ),
        ),
    };
    const points = {
        forDomain: jest.fn(() => Promise.resolve(portalPoints)),
    };
    const state: PortalViewState = {
        ...DEFAULT_VIEW,
        badgesMain: portal.badgesMain ?? [],
        callView: { ...(portal.callView ?? CALL_VIEW_DEFAULTS) },
    };
    const portalView = {
        read: jest.fn<Promise<PortalViewState>, [string]>(() =>
            portal.error
                ? Promise.reject(portal.error)
                : Promise.resolve(state),
        ),
    };
    const rules =
        portal.analysisRules === undefined
            ? undefined
            : {
                  forDomain: jest.fn(() =>
                      Promise.resolve(portal.analysisRules),
                  ),
              };
    const useCase = new CallsListUseCase(
        loader as unknown as CallListIndexLoader,
        clients as unknown as CallClientTitlesService,
        links as unknown as CallPageLinkService,
        leads as unknown as CallPageLeadService,
        points as unknown as CallListPointsProvider,
        portalView as unknown as PortalViewReader,
        rules as unknown as AnalysisRulesLoader | undefined,
    );
    return {
        useCase,
        loader,
        clients,
        links,
        leads,
        points,
        portalView,
        rules,
        index,
    };
}
