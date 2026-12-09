import {
    BadRequestException,
    ForbiddenException,
    Injectable,
    Logger,
} from '@nestjs/common';
import { hidesEveryCommonReportTab } from '@lib/portal-lib/store/app-settings';
import { CallListPointsProvider } from '../ai-analytics/calls/calls-list-points.provider';
import { RequesterAccessService } from '../ai-analytics/domain/access/requester-access.service';
import type { AiRequestBaseDto } from '../ai-analytics/dto/ai-request-base.dto';
import type { PortalViewSaveRequestDto } from './dto/portal-view-request.dto';
import type { PortalViewResponseDto } from './dto/portal-view.dto';
import { PORTAL_VIEW_MESSAGES } from './portal-view.const';
import { PortalViewAuthorReader } from './portal-view.author.reader';
import { callViewChanges } from './portal-view-call-view.util';
import { PortalViewIndicatorsService } from './portal-view-indicators.service';
import {
    isGiven,
    labelsChangeProblem,
    normalizeLabelsChange,
    planColumnsChanges,
    withoutDueLabels,
} from './portal-view-labels.util';
import { buildViewOptions } from './portal-view.options.util';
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

/** Переданное в запросе значение флага «К исполнению»; null и отсутствие — не задано. */
const dueEnabledOf = (
    request: Pick<PortalViewSaveRequestDto, 'dueEnabled'>,
): boolean | undefined =>
    isGiven(request.dueEnabled) ? request.dueEnabled : undefined;

/**
 * Запрос сохранения → изменения без повторов. Неизвестный общий бейдж —
 * 400: так опечатка во фронте не уходит в настройку молча. Пункты методики
 * («m:…») остаются как есть — методика портала может смениться. Скрыть
 * сразу все вкладки, которые видят все сотрудники, нельзя — тоже 400: у
 * сотрудника без прав на остальные вкладки не осталось бы ни одной.
 * Свои названия заменяют набор целиком: пустое значение убирает ключ,
 * ключ не из каталога показателей портала — 400; null — «не менять».
 * Исключение — выключение «К исполнению» тем же запросом: названия его
 * колонок отбрасываются молча (в каталоге их уже нет, а фронт мог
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
              dueEnabledOf(request) === false
                  ? withoutDueLabels(request.labels)
                  : request.labels,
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
        ...(callView === undefined ? {} : { callView }),
    };
}

/**
 * «Настройки отчёта» портала: чтение (любой пользователь) и сохранение
 * (руководитель группы и выше, суперпользователь). Настройки общие на
 * портал и управляют всем отчётом KPI, не только вкладкой AI, поэтому
 * права берутся из структуры продаж, а не из включённости AI-аналитики.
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
        return this.present(request.domain, view, mayEditView(access));
    }

    /**
     * Каталог для сохранения: с «К исполнению» из запроса, если он передан, —
     * так в одном запросе можно и включить показатели, и назвать их; иначе
     * по текущей настройке портала.
     */
    private async indicatorsForSave(
        request: PortalViewSaveRequestDto,
    ): Promise<PortalViewIndicator[]> {
        const dueEnabled = dueEnabledOf(request);
        // Без своих названий в запросе проверять нечего: сбой чтения портала
        // не мешает сохранить остальное.
        return isGiven(request.labels)
            ? this.indicators.forDomain(request.domain, dueEnabled)
            : this.indicatorsOrEmpty(request.domain, dueEnabled);
    }

    async save(
        request: PortalViewSaveRequestDto,
    ): Promise<PortalViewResponseDto> {
        const { domain, requesterUserId } = request;
        const access = await this.access.resolve(domain, requesterUserId);
        if (!mayEditView(access)) {
            throw new ForbiddenException(PORTAL_VIEW_MESSAGES.forbidden);
        }
        // Каталог нужен для проверки своих названий и для ответа — читается
        // один раз на запрос.
        const indicators = await this.indicatorsForSave(request);
        const changes = toChanges(request, indicators);
        // Пустой запрос ничего не меняет и не должен ставить подпись «менял».
        if (!hasChanges(changes)) {
            const view = await this.reader.read(domain);
            return this.present(domain, view, true, indicators);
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
        return this.present(domain, view, true, indicators);
    }

    private async present(
        domain: string,
        view: PortalViewState,
        canEdit: boolean,
        knownIndicators?: readonly PortalViewIndicator[],
    ): Promise<PortalViewResponseDto> {
        const [supportUrl, points, indicators] = await Promise.all([
            this.supportUrl.read(),
            this.points.forDomain(domain),
            knownIndicators ?? this.indicatorsOrEmpty(domain, view.dueEnabled),
        ]);
        return {
            view,
            canEdit,
            supportUrl,
            options: buildViewOptions(points, indicators),
        };
    }

    /**
     * Каталог для ответа. Чтение настроек идёт при каждом открытии отчёта:
     * сбой чтения портала не должен его ронять — без каталога страница
     * настроек покажет пустой список названий, а вкладки, графики и бейджи
     * продолжат работать.
     */
    private async indicatorsOrEmpty(
        domain: string,
        dueEnabled?: boolean,
    ): Promise<PortalViewIndicator[]> {
        try {
            return await this.indicators.forDomain(domain, dueEnabled);
        } catch (error) {
            this.logger.warn(
                `Каталог показателей портала ${domain} не прочитан: ${(error as Error).message}`,
            );
            return [];
        }
    }
}
