import { Injectable, NotFoundException, Optional } from '@nestjs/common';
import { pickActiveAnalysis, withoutSpeakerLabels } from '@lib/call-lib';
import { PbxAicallSmartService } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';
import type { CallViewSettings } from '@lib/portal-lib/store/app-settings';
import { PortalViewReader } from '../../portal-view/portal-view.reader';
import { applyCallViewToPage } from '../call-view/call-page-view.strip';
import { callViewFor, viewerRoleMatters } from '../call-view/call-view.util';
import { AnalysisRulesLoader } from '../domain/loaders/analysis-rules.loader';
import { toCallEntityType } from '../domain/loaders/call-entity.loader';
import { buildSmartItemLink } from '../domain/presenter/smart-link.util';
import { readCallPageAnalysis } from './call-page-analysis.reader';
import {
    CallPageCallResolver,
    type CallPageCall,
} from './call-page-call.resolver';
import { CallPageConversationService } from './call-page-conversation.service';
import { isSectionScoreSignal } from './call-page-highlights.presenter';
import { CallPageManagerNameService } from './call-page-manager-name.service';
import { CallPageSpeakerLabelsService } from './call-page-speaker-labels.service';
import { CallPageViewerResolver } from './call-page-viewer.resolver';
import { CALL_PAGE_MESSAGES } from './call-page.const';
import { presentCallPage } from './call-page.presenter';
import type { CallPageDto } from './dto/call-page.dto';

/** Карточка сделки, лида, компании или контакта звонка в Битрикс24. */
export function crmEntityUrl(
    domain: string,
    entityType: string | null,
    entityId: string | null,
): string | null {
    const type = toCallEntityType(entityType ?? '');
    const id = Number(entityId);
    if (type === null || !Number.isInteger(id) || id <= 0) return null;
    return `https://${domain}/crm/${type}/details/${id}/`;
}

/**
 * Страница разбора звонка по ссылке-пропуску: строка расшифровки, действующий
 * разбор, имя менеджера и ссылки в Битрикс — в готовую карточку. Звонок из
 * нескольких записей показывается целиком, где бы ни открыли ссылку
 * (CallPageConversationService).
 *
 * Вид разбора портала (`PortalViewReader.callView`) убирает из карточки
 * скрытое (call-view/call-page-view.strip). Чтение настроек не глушится:
 * без них не понять, что скрыть, и отдавать скрытое нельзя. Роль зрителя
 * нужна только при «рекомендации только руководителям» — тогда её узнаёт
 * CallPageViewerResolver по личному ключу руководителя.
 *
 * Правила разбора портала (`AnalysisRulesLoader`) меняют только подпись типа
 * звонка: с правилом «один холодный звонок» типы cold и call подписаны
 * «Холодный звонок». Сохранённый код типа не трогается — от него зависят
 * чек-листы и факты. Правила не прочитались — подпись прежняя.
 */
@Injectable()
export class CallPageUseCase {
    constructor(
        private readonly calls: CallPageCallResolver,
        private readonly managers: CallPageManagerNameService,
        private readonly aicallSmart: PbxAicallSmartService,
        private readonly conversations: CallPageConversationService,
        private readonly portalView: PortalViewReader,
        private readonly viewer: CallPageViewerResolver,
        @Optional()
        private readonly speakerLabels?: CallPageSpeakerLabelsService,
        @Optional()
        private readonly analysisRules?: AnalysisRulesLoader,
    ) {}

    /**
     * @param token ссылка-пропуск звонка
     * @param leadToken личный ключ руководителя к этому звонку, если страницу
     * открыли по личной ссылке из отчёта
     */
    async load(token: string, leadToken?: string): Promise<CallPageDto> {
        const opened = await this.calls.resolve(token);
        // Подписи говорящих — только пока разметка включена на портале;
        // иначе реплики без говорящего, как раньше.
        const rowView = this.speakerLabels
            ? await this.speakerLabels.viewOf(opened.domain)
            : withoutSpeakerLabels;
        const { call, source } = await this.conversations.resolve(
            opened,
            rowView,
        );
        const analysis = pickActiveAnalysis(call.records);
        const view = analysis
            ? readCallPageAnalysis(analysis.user_result as unknown)
            : null;
        if (analysis === null || view === null) {
            throw new NotFoundException(CALL_PAGE_MESSAGES.noAnalysis);
        }
        const [managerName, smartUrl, settings, analysisRules] =
            await Promise.all([
                this.managers.nameOf(call.domain, call.row.userId),
                this.smartUrl(call, analysis.report_item_id),
                this.portalView.callView(call.domain),
                this.rulesOf(call.domain),
            ]);
        const page = presentCallPage({
            call: source,
            view,
            managerName,
            smartUrl,
            crmUrl: crmEntityUrl(
                call.domain,
                call.row.entityType,
                call.row.entityId,
            ),
            analysisRules,
        });
        const leader = await this.viewerIsLeader(
            settings,
            call.domain,
            token,
            leadToken,
        );
        return applyCallViewToPage(page, callViewFor(settings, leader), {
            signalFromSections: isSectionScoreSignal(view),
        });
    }

    /** Правила разбора портала; загрузчик не подключён — правил нет. */
    private async rulesOf(
        domain: string,
    ): Promise<readonly PortalAnalysisRuleCode[]> {
        return this.analysisRules ? this.analysisRules.forDomain(domain) : [];
    }

    /** Роль зрителя — только если от неё что-то зависит. */
    private async viewerIsLeader(
        settings: CallViewSettings,
        domain: string,
        token: string,
        leadToken: string | undefined,
    ): Promise<boolean> {
        if (!viewerRoleMatters(settings)) return false;
        return this.viewer.isLeader(domain, token, leadToken);
    }

    /** Карточка разбора в Битриксе; смарт не установлен или элемента нет — null. */
    private async smartUrl(
        call: CallPageCall,
        reportItemId: string | null | undefined,
    ): Promise<string | null> {
        const itemId = Number(reportItemId);
        if (!Number.isInteger(itemId) || itemId <= 0) return null;
        const info = await this.aicallSmart
            .resolveInfo(call.domain)
            .catch(() => null);
        return buildSmartItemLink(
            call.domain,
            info?.entityTypeId ?? null,
            itemId,
        );
    }
}
