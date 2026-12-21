import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    Logger,
} from '@nestjs/common';
import { hidesEveryCommonReportTab } from '@lib/portal-lib/store/app-settings';
import { CallListPointsProvider } from '../ai-analytics/calls/calls-list-points.provider';
import {
    RequesterAccessService,
    type RequesterAccess,
} from '../ai-analytics/domain/access/requester-access.service';
import type { AiRequestBaseDto } from '../ai-analytics/dto/ai-request-base.dto';
import type { ReportViewOptions } from '../report';
import type { PortalViewSaveRequestDto } from './dto/portal-view-request.dto';
import type { PortalViewResponseDto } from './dto/portal-view.dto';
import { PORTAL_VIEW_MESSAGES } from './portal-view.const';
import { PortalViewAuthorReader } from './portal-view.author.reader';
import { callViewChanges } from './portal-view-call-view.util';
import {
    breakdownsChanges,
    breakdownsSwitches,
    withCodeTitles,
    withoutStaleBreakdownLabels,
} from './portal-view-breakdowns.util';
import {
    PortalViewIndicatorsService,
    type PortalViewBreakdownOptions,
} from './portal-view-indicators.service';
import {
    isGiven,
    labelsChangeProblem,
    normalizeLabelsChange,
    planColumnsChanges,
    withoutSwitchedOffLabels,
} from './portal-view-labels.util';
import { buildViewOptions } from './portal-view.options.util';
import {
    mayEditTableView,
    tableViewChanges,
    touchesTableView,
} from './portal-view-table.util';
import { PortalViewReader } from './portal-view.reader';
import { PortalViewSupportUrlReader } from './portal-view.support-url.reader';
import type {
    PortalViewChanges,
    PortalViewIndicator,
    PortalViewState,
} from './portal-view.types';
import {
    changeFields,
    hasChanges,
    mayEditView,
    normalizeTabsHidden,
    toSettingsPatch,
    uniqueList,
    unknownGeneralBadgeIds,
} from './portal-view.util';
import { PortalViewWriter } from './portal-view.writer';

/**
 * Переданный в запросе состав колонок («К исполнению», звонки по решению
 * отдельно, просрочки по задачам, подколонки); null и отсутствие — не
 * задано (берётся из настроек).
 */
const viewSwitchesOf = (
    request: Pick<
        PortalViewSaveRequestDto,
        | 'dueEnabled'
        | 'decisionCallsEnabled'
        | 'tasksOverdueEnabled'
        | 'tagColumns'
        | 'clientTypeSplit'
        | 'clientTypeCommerceMerge'
        | 'takenToWorkEnabled'
        | 'takenToWorkCommerceTypes'
        | 'sentToDecisionEnabled'
    >,
): ReportViewOptions => ({
    ...(isGiven(request.dueEnabled) ? { dueEnabled: request.dueEnabled } : {}),
    ...(isGiven(request.decisionCallsEnabled)
        ? { decisionCallsEnabled: request.decisionCallsEnabled }
        : {}),
    ...breakdownsSwitches(breakdownsChanges(request)),
});

/** Состав колонок сохранённого вида — для каталога показателей ответа. */
const viewSwitchesOfState = (view: PortalViewState): ReportViewOptions => ({
    dueEnabled: view.dueEnabled,
    decisionCallsEnabled: view.decisionCallsEnabled,
    tasksOverdueEnabled: view.tasksOverdueEnabled,
    tagColumns: withCodeTitles(view.tagColumns),
    clientTypeSplit: view.clientTypeSplit,
    clientTypeCommerceMerge: view.clientTypeCommerceMerge === true,
    takenToWorkEnabled: view.takenToWorkEnabled,
    takenToWorkCommerceTypes: view.takenToWorkCommerceTypes,
    sentToDecisionEnabled: view.sentToDecisionEnabled,
});

const NO_BREAKDOWN_OPTIONS: PortalViewBreakdownOptions = {
    tags: [],
    breakdownBases: [],
};

/**
 * Запрос сохранения → изменения без повторов. Неизвестный общий бейдж —
 * 400: так опечатка во фронте не уходит в настройку молча. Пункты методики
 * («m:…») остаются как есть — методика портала может смениться. Скрыть
 * сразу все вкладки, которые видят все сотрудники, нельзя — тоже 400: у
 * сотрудника без прав на остальные вкладки не осталось бы ни одной.
 * Свои названия заменяют набор целиком: пустое значение убирает ключ,
 * ключ не из каталога показателей портала — 400; null — «не менять».
 * Исключение — выключение «К исполнению» или отдельных звонков по решению
 * тем же запросом: названия их колонок отбрасываются молча (в каталоге их уже нет, а фронт мог
 * прислать их из прежнего каталога). Вид разбора звонка меняется по
 * полям: только переданные (варианты и флаги проверяет DTO).
 */
function toChanges(
    request: PortalViewSaveRequestDto,
    indicators: readonly PortalViewIndicator[],
): PortalViewChanges {
    const badgesMain =
        request.badgesMain === undefined
            ? undefined
            : uniqueList(request.badgesMain);
    if (badgesMain && unknownGeneralBadgeIds(badgesMain).length > 0) {
        throw new BadRequestException(PORTAL_VIEW_MESSAGES.unknownBadge);
    }
    const tabsHidden =
        request.tabsHidden === undefined
            ? undefined
            : normalizeTabsHidden(request.tabsHidden);
    if (tabsHidden && hidesEveryCommonReportTab(tabsHidden)) {
        throw new BadRequestException(PORTAL_VIEW_MESSAGES.noCommonTab);
    }
    const labels = isGiven(request.labels)
        ? normalizeLabelsChange(
              withoutStaleBreakdownLabels(
                  withoutSwitchedOffLabels(
                      request.labels,
                      viewSwitchesOf(request),
                  ),
                  indicators,
              ),
          )
        : undefined;
    const labelsProblem = labels && labelsChangeProblem(labels, indicators);
    if (labelsProblem) {
        throw new BadRequestException(PORTAL_VIEW_MESSAGES[labelsProblem]);
    }
    const callView = callViewChanges(request.callView);
    return {
        ...(tabsHidden === undefined ? {} : { tabsHidden }),
        ...(request.chartsEnabled === undefined
            ? {}
            : { chartsEnabled: request.chartsEnabled }),
        ...(badgesMain === undefined ? {} : { badgesMain }),
        ...(labels === undefined ? {} : { labels }),
        ...planColumnsChanges(request),
        ...(isGiven(request.dueEnabled)
            ? { dueEnabled: request.dueEnabled }
            : {}),
        ...(isGiven(request.decisionCallsEnabled)
            ? { decisionCallsEnabled: request.decisionCallsEnabled }
            : {}),
        ...breakdownsChanges(request),
        ...tableViewChanges(request),
        ...(callView === undefined ? {} : { callView }),
    };
}

/** Права пользователя на «Настройки отчёта» — в ответе обеих ручек. */
interface PortalViewRights {
    canEdit: boolean;
    canEditTableView: boolean;
}

const rightsOf = (access: RequesterAccess): PortalViewRights => ({
    canEdit: mayEditView(access),
    canEditTableView: mayEditTableView(access),
});

/**
 * «Настройки отчёта» портала: чтение (любой пользователь) и сохранение
 * (руководитель группы и выше, суперпользователь; вид таблиц портала по
 * умолчанию — только суперпользователь). Настройки общие на портал и
 * управляют всем отчётом KPI, не только вкладкой AI, поэтому права
 * берутся из структуры продаж, а не из включённости AI-аналитики.
 */
@Injectable()
export class PortalViewUseCase {
    private readonly logger = new Logger(PortalViewUseCase.name);

    constructor(
        private readonly access: RequesterAccessService,
        private readonly reader: PortalViewReader,
        private readonly writer: PortalViewWriter,
        private readonly author: PortalViewAuthorReader,
        private readonly supportUrl: PortalViewSupportUrlReader,
        private readonly points: CallListPointsProvider,
        private readonly indicators: PortalViewIndicatorsService,
    ) {}

    async get(request: AiRequestBaseDto): Promise<PortalViewResponseDto> {
        const [access, view] = await Promise.all([
            this.access.resolve(request.domain, request.requesterUserId),
            this.reader.read(request.domain),
        ]);
        return this.present(request.domain, view, rightsOf(access));
    }

    /**
     * Каталог для сохранения: с флагами состава колонок из запроса, если они
     * переданы, — так в одном запросе можно и включить показатели, и назвать
     * их; иначе по текущим настройкам портала.
     */
    private async indicatorsForSave(
        request: PortalViewSaveRequestDto,
    ): Promise<PortalViewIndicator[]> {
        const switches = viewSwitchesOf(request);
        // Без своих названий в запросе проверять нечего: сбой чтения портала
        // не мешает сохранить остальное.
        return isGiven(request.labels)
            ? this.indicators.forDomain(request.domain, switches)
            : this.indicatorsOrEmpty(request.domain, switches);
    }

    async save(
        request: PortalViewSaveRequestDto,
    ): Promise<PortalViewResponseDto> {
        const { domain, requesterUserId } = request;
        const access = await this.access.resolve(domain, requesterUserId);
        if (!mayEditView(access)) {
            throw new ForbiddenException(PORTAL_VIEW_MESSAGES.forbidden);
        }
        // Вид таблиц портала по умолчанию — строже: только суперпользователь.
        if (
            touchesTableView(tableViewChanges(request)) &&
            !mayEditTableView(access)
        ) {
            throw new ForbiddenException(
                PORTAL_VIEW_MESSAGES.tableViewForbidden,
            );
        }
        const rights = rightsOf(access);
        // Каталог нужен для проверки своих названий и для ответа — читается
        // один раз на запрос.
        const indicators = await this.indicatorsForSave(request);
        const changes = toChanges(request, indicators);
        // Пустой запрос ничего не меняет и не должен ставить подпись «менял».
        if (!hasChanges(changes)) {
            const view = await this.reader.read(domain);
            return this.present(domain, view, rights, indicators);
        }

        const updatedBy = await this.author.nameOf(domain, requesterUserId);
        const view = await this.writer.write(
            domain,
            toSettingsPatch(changes, {
                updatedBy,
                updatedAt: new Date().toISOString(),
            }),
        );
        this.logger.log(
            `Вид отчёта портала ${domain} изменён: ${updatedBy} (id ${requesterUserId}), ` +
                `поля: ${changeFields(changes).join(', ')}`,
        );
        return this.present(domain, view, rights, indicators);
    }

    private async present(
        domain: string,
        view: PortalViewState,
        rights: PortalViewRights,
        knownIndicators?: readonly PortalViewIndicator[],
    ): Promise<PortalViewResponseDto> {
        const [supportUrl, points, indicators, breakdowns] = await Promise.all([
            this.supportUrl.read(),
            this.points.forDomain(domain),
            knownIndicators ??
                this.indicatorsOrEmpty(domain, viewSwitchesOfState(view)),
            this.breakdownOptionsOrEmpty(domain, viewSwitchesOfState(view)),
        ]);
        return {
            view,
            ...rights,
            supportUrl,
            options: buildViewOptions(points, indicators, breakdowns),
        };
    }

    /** Признаки и показатели для подколонок; сбой чтения — пусто (как каталог). */
    private async breakdownOptionsOrEmpty(
        domain: string,
        switches: ReportViewOptions,
    ): Promise<PortalViewBreakdownOptions> {
        try {
            return await this.indicators.breakdownOptions(domain, switches);
        } catch (error) {
            this.logger.warn(
                `Признаки и показатели подколонок портала ${domain} не прочитаны: ${(error as Error).message}`,
            );
            return NO_BREAKDOWN_OPTIONS;
        }
    }

    /**
     * Каталог для ответа. Чтение настроек идёт при каждом открытии отчёта:
     * сбой чтения портала не должен его ронять — без каталога страница
     * настроек покажет пустой список названий, а вкладки, графики и бейджи
     * продолжат работать.
     */
    private async indicatorsOrEmpty(
        domain: string,
        switches?: ReportViewOptions,
    ): Promise<PortalViewIndicator[]> {
        try {
            return await this.indicators.forDomain(domain, switches);
        } catch (error) {
            this.logger.warn(
                `Каталог показателей портала ${domain} не прочитан: ${(error as Error).message}`,
            );
            return [];
        }
    }
}
