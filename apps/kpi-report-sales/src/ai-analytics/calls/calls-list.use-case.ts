import {
    ForbiddenException,
    Injectable,
    Logger,
    Optional,
} from '@nestjs/common';
import { CallPageLeadService, CallPageLinkService } from '@lib/call-lib';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { CallViewSettings } from '@lib/portal-lib/store/app-settings';
import { PortalViewReader } from '../../portal-view/portal-view.reader';
import { badgesMainSetOf } from '../../portal-view/portal-view.util';
import { viewerCallPageUrls } from '../call-page/call-page-viewer-links.util';
import {
    applyCallViewToList,
    applyCallViewToQuery,
} from '../call-view/calls-list-view.strip';
import {
    CALL_VIEW_UNREADABLE,
    callViewFor,
    isLeaderViewer,
} from '../call-view/call-view.util';
import {
    normalizeUserId,
    type RequesterAccess,
} from '../domain/access/perimeter.util';
import { AnalysisRulesLoader } from '../domain/loaders/analysis-rules.loader';
import { CallClientTitlesService } from './call-client-titles.service';
import { CALLS_LIST_MESSAGES, CALLS_LIST_ROLES } from './calls-list.const';
import {
    badgeFacets,
    callTypesLockOf,
    filterByBadges,
    pointFacets,
    type CallListMainOverride,
} from './calls-list-badges.filter';
import {
    callListFacets,
    filterCallRows,
    pageOfRows,
    sortCallRows,
    visibleCallRows,
} from './calls-list.filter';
import { linkIdOf, isEarlyRow } from './calls-list-conversation.util';
import { CallListIndexLoader } from './calls-list-index.loader';
import { pointIndexMap } from './calls-list-points.util';
import { CallListPointsProvider } from './calls-list-points.provider';
import { callListQueryOf, presentCallListItem } from './calls-list.presenter';
import {
    callListIndexWithRules,
    callListPointDefsWithRules,
    callListQueryWithRules,
} from './calls-list-rules.util';
import type { CallListBadgeContext } from './calls-list.types';
import type { CallsListRequestDto } from './dto/calls-list-request.dto';
import type { CallsListResponseDto } from './dto/calls-list.dto';

/** Раздел открыт руководителям по структуре и суперпользователю; иначе 403. */
export function assertCallsListAccess(access: RequesterAccess): void {
    const leader = (CALLS_LIST_ROLES as readonly string[]).includes(
        access.role,
    );
    if (!leader && access.isSuperUser !== true) {
        throw new ForbiddenException(CALLS_LIST_MESSAGES.leadersOnly);
    }
}

/** Из «Вида отчёта» портала списку нужны основные бейджи и вид разбора. */
interface CallsListPortalView {
    mainOverride: CallListMainOverride;
    settings: CallViewSettings;
}

/**
 * Раздел «Разборы звонков» отчёта KPI: страница списка разборов за период
 * с фильтрами, порядком, фасетами и сводкой отзывов руководителей.
 *
 * Выборка периода общая на портал (кэш 5 минут), периметр пользователя,
 * фильтры, порядок и страница применяются к ней в памяти. Только на
 * строки страницы читаются клиенты звонков и выпускаются ссылки.
 * Менеджеру раздел закрыт (403) — отзывы руководителей он не видит.
 *
 * Бейджи звонков и пункты методики портала — фильтры поверх прочих: сначала
 * менеджеры, типы, оценка и отзывы (`base`), затем выбранные бейджи. Счётчики
 * бейджей и пунктов считаются по `base`: сколько звонков останется, если
 * добавить бейдж к выбранным. Какие бейджи видны в строке фильтров сразу —
 * из настроек отчёта портала («Вид отчёта», `PortalViewReader`); портал не
 * выбирал — основные по справочнику бейджей и по отметкам методики.
 *
 * Вид разбора портала (тот же «Вид отчёта», одно чтение на запрос) решает,
 * что скрыть: запрос не сортирует и не отбирает по скрытому, ответ — без
 * скрытых оценок и бейджей (call-view/calls-list-view.strip).
 *
 * Правила разбора портала (`AnalysisRulesLoader`) приводят типы звонков к
 * тому, какими они считаются на портале: сразу после загрузки, на копии
 * выборки (calls-list-rules.util) — кэш выборки хранит сохранённые коды. С
 * правилом «один холодный звонок» сохранённый тип call показывается,
 * отбирается и считается как cold с подписью «Холодный звонок». Правила не
 * прочитались или их нет — список прежний.
 */
@Injectable()
export class CallsListUseCase {
    private readonly logger = new Logger(CallsListUseCase.name);

    constructor(
        private readonly index: CallListIndexLoader,
        private readonly clients: CallClientTitlesService,
        private readonly links: CallPageLinkService,
        private readonly leads: CallPageLeadService,
        private readonly points: CallListPointsProvider,
        private readonly portalView: PortalViewReader,
        @Optional()
        private readonly analysisRules?: AnalysisRulesLoader,
    ) {}

    async execute(
        dto: CallsListRequestDto,
        access: RequesterAccess,
        now: Date = new Date(),
    ): Promise<CallsListResponseDto> {
        assertCallsListAccess(access);
        const [stored, portalPoints, portal, rules] = await Promise.all([
            this.index.load(dto.domain, dto.from, dto.to, now),
            this.points.forDomain(dto.domain),
            this.portalViewOf(dto.domain),
            this.rulesOf(dto.domain),
        ]);
        // Единственное место, где тип звонка приводится к правилам портала:
        // выборка, типы пунктов методики и фильтр запроса — на копиях.
        const index = callListIndexWithRules(stored, rules);
        const pointDefs = callListPointDefsWithRules(portalPoints.defs, rules);
        const { mainOverride } = portal;
        const view = callViewFor(portal.settings, isLeaderViewer(access));
        const query = callListQueryWithRules(
            applyCallViewToQuery(callListQueryOf(dto), view),
            rules,
        );
        const visible = visibleCallRows(index, access);
        const base = filterCallRows(visible, index.reviews, query);
        const badgeContext: CallListBadgeContext = {
            pointIndex: pointIndexMap(index.pointCodes),
            pointDefs,
        };
        const matched = sortCallRows(
            filterByBadges(base, query, badgeContext),
            query.sort,
        );
        const rows = pageOfRows(matched, query.page, query.pageSize);
        const ids = rows.map(row => row.transcriptionId);
        // Ранняя запись разговора ведёт на страницу главной записи.
        const linkIds = [...new Set(rows.map(linkIdOf))];
        const requesterId = normalizeUserId(dto.requesterUserId);
        const [clients, urls] = await Promise.all([
            this.clients.titlesFor(dto.domain, ids),
            // Все строки списка — менеджеров из периметра руководителя:
            // личная ссылка с правом на отзыв уместна на каждую.
            viewerCallPageUrls(
                { links: this.links, leads: this.leads },
                dto.domain,
                linkIds,
                { requesterId, access },
            ),
        ]);
        const earlyTotal = matched.filter(isEarlyRow).length;
        return applyCallViewToList(
            {
                items: rows.map(row =>
                    presentCallListItem(row, {
                        index,
                        requesterId,
                        clients,
                        urls,
                        points: badgeContext,
                        mainOverride,
                        analysisRules: rules,
                    }),
                ),
                total: matched.length,
                ...(earlyTotal > 0 ? { earlyRecordsTotal: earlyTotal } : {}),
                page: query.page,
                pageSize: query.pageSize,
                facets: {
                    ...callListFacets(visible, index.managerNames, rules),
                    badges: badgeFacets(
                        base,
                        query,
                        badgeContext,
                        mainOverride,
                    ),
                    points: pointFacets(
                        base,
                        query,
                        badgeContext,
                        mainOverride,
                    ),
                    methodology: portalPoints.methodology,
                },
                callTypesLock: callTypesLockOf(query.points, pointDefs),
            },
            view,
        );
    }

    /** Правила разбора портала; загрузчик не подключён — правил нет. */
    private async rulesOf(
        domain: string,
    ): Promise<readonly PortalAnalysisRuleCode[]> {
        return this.analysisRules ? this.analysisRules.forDomain(domain) : [];
    }

    /**
     * «Вид отчёта» портала одним чтением: основные бейджи (id общего
     * бейджа или «m:» и код пункта; null — портал не выбирал) и вид
     * разбора. Настройки не прочитались — список всё равно отвечает: набор
     * бейджей по умолчанию, а вид разбора — в безопасную сторону, без
     * оценок и рекомендаций (CALL_VIEW_UNREADABLE).
     */
    private async portalViewOf(domain: string): Promise<CallsListPortalView> {
        try {
            const view = await this.portalView.read(domain);
            return {
                mainOverride: badgesMainSetOf(view.badgesMain),
                settings: view.callView,
            };
        } catch (error) {
            this.logger.warn(
                `Вид отчёта портала ${domain} не прочитан: набор бейджей по умолчанию, оценки и рекомендации скрыты: ${(error as Error).message}`,
            );
            return { mainOverride: null, settings: CALL_VIEW_UNREADABLE };
        }
    }
}
