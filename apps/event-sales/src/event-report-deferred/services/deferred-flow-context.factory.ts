import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx/pbx.service';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx';
import {
    EnumPortalAppCode,
    EventTagDefinition,
    getPortalAppDefaults,
    parseEventTags,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    LeadUfDefinitions,
    LeadUfDefinitionsService,
} from '../../shared/portal-fields';
import { EventSalesFlowDto } from '../../event-report/dto/event-sale-flow/event-sales-flow.dto';
import { EventReportInitService } from '../../event-report/services/init/event-report-init.service';
import { EventReportContext } from '../../event-report/services/context/event-report.context';
import { EventReportActingManagerService } from '../../event-report/services/acting-manager/event-report-acting-manager.service';
import { resolveEventReportKpiSigns } from '../../event-report/services/kpi-list/event-report-kpi-signs';
import { EventReportKpiHistorySignsService } from '../../event-report/services/kpi-list/history/kpi-history-signs.service';
import {
    DEFAULT_FIELD_POLICY_SETTINGS,
    DEFAULT_STAGE_RULE_SETTINGS,
    EventFieldPolicySettings,
    EventStageRuleSettings,
} from '../../event-report/services/entity/field-policy';

/** Всё, что нужно шагам досылки: инстанс портала и контекст отчёта. */
export interface DeferredFlowContext {
    bitrix: BitrixService;
    portal: PortalModel;
    ctx: EventReportContext;
}

/**
 * Сборка контекста отчёта для ДОСЫЛКИ хвоста.
 *
 * Ровно те же три шага, что и в начале обычного flow: `PBXService.init` →
 * `EventReportInitService.loadContext` (ОДИН ЧИТАЮЩИЙ батч, ни одной
 * пишущей команды) → `EventReportContext` с классами поведения полей.
 * Переиспользуются те же сервисы; здесь нет ни одной строки доменной
 * логики отчёта.
 *
 * Почему резолв настроек живёт тут, а не берётся у `EventReportUseCase`:
 * там он приватный, а трогать существующий flow нельзя ни строкой (план
 * А5). Поведение при недоступных настройках повторено ОСОЗНАННО — дефолты
 * СХЕМЫ, а не выключение расчёта: упавший Redis не повод писать в карточку
 * заведомо врущие даты.
 *
 * Инстанса bitrix у сервиса нет (CLAUDE.md) — он рождается в методе и
 * уезжает наружу возвращаемым значением.
 */
@Injectable()
export class DeferredFlowContextFactory {
    private readonly logger = new Logger(DeferredFlowContextFactory.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly initService: EventReportInitService,
        private readonly appSettings: PortalAppSettingsService,
        private readonly ufDefinitions: LeadUfDefinitionsService,
        // Режим руководителя: пометка «кто отчитался» и уведомление
        // сотруднику — тем же сервисом, что у обычного flow.
        private readonly actingManager: EventReportActingManagerService,
    ) {}

    async build(
        domain: string,
        payload: EventSalesFlowDto,
    ): Promise<DeferredFlowContext> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);

        // Читающий батч: досылке нужен тот же снимок сущностей, что и flow.
        // Пишущих команд здесь нет — ядро отчёта уже исполнил браузер.
        const init = await this.initService.loadContext(
            payload,
            bitrix,
            portal,
        );
        const ctx = new EventReportContext(payload, portal, init);
        ctx.setFieldPolicySettings(
            await this.resolveFieldPolicySettings(domain),
        );
        ctx.setStageRuleSettings(await this.resolveStageRuleSettings(domain));
        // Досылка может создать основную сделку (set_base_deal) — название
        // по той же настройке, что у обычного flow.
        ctx.setBaseDealTitleAssign(
            await this.resolveBaseDealTitleAssign(domain),
        );
        // Режим руководителя: досылаемые KPI-записи обязаны нести ту же
        // пометку, что и записи обычного flow.
        ctx.setActingManager(await this.actingManager.resolve(payload));
        // Досылка пишет KPI вместо браузера — с теми же признаками.
        ctx.setKpiSigns(
            resolveEventReportKpiSigns(
                ctx,
                await this.resolveEventTags(domain),
            ),
        );
        // «Взят в работу» и «На решение» по истории клиента — как у
        // обычного flow: KPI браузер не писал, история ещё прежняя.
        await new EventReportKpiHistorySignsService(bitrix, portal).apply(ctx, {
            enabled: () => this.resolveKpiHistorySignsEnabled(domain),
            pauseDays: () => this.resolveTakenToWorkPauseDays(domain),
        });

        return { bitrix, portal, ctx };
    }

    /**
     * Уведомление сотруднику «руководитель отработал ваше дело». Обычный
     * отчёт — ни одного запроса; ошибка отправки гасится внутри сервиса.
     */
    async notifyActingManager(
        ctx: EventReportContext,
        bitrix: BitrixService,
    ): Promise<void> {
        await this.actingManager.notify(ctx, bitrix);
    }

    /**
     * Правила стадий основной воронки — тем же чтением, что и у основного
     * use-case; недоступны — дефолт схемы (исключение выключено).
     */
    private async resolveStageRuleSettings(
        domain: string,
    ): Promise<EventStageRuleSettings> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return {
                refineStageOnPlan: Boolean(settings.withRefineStageOnPlan),
            };
        } catch (error) {
            this.logger.warn(
                `[deferred] настройки ${domain} недоступны — правила стадий ` +
                    `на дефолтах схемы (${(error as Error).message})`,
            );
            return DEFAULT_STAGE_RULE_SETTINGS;
        }
    }

    /**
     * Каталог признаков событий (`event_tags`); настройки недоступны —
     * пустой каталог: ручные признаки не пишутся, автоматические — да.
     */
    private async resolveEventTags(
        domain: string,
    ): Promise<EventTagDefinition[]> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return parseEventTags(settings.eventTags);
        } catch (error) {
            this.logger.warn(
                `[deferred] настройки ${domain} недоступны — признаки событий ` +
                    `без каталога (${(error as Error).message})`,
            );
            return [];
        }
    }

    /**
     * Рубильник автопризнаков по истории (`kpi_history_signs_enabled`);
     * настройки недоступны — выключено.
     */
    private async resolveKpiHistorySignsEnabled(
        domain: string,
    ): Promise<boolean> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return settings.kpiHistorySignsEnabled === true;
        } catch (error) {
            this.logger.warn(
                `[deferred] настройки ${domain} недоступны — автопризнаки по ` +
                    `истории выключены (${(error as Error).message})`,
            );
            return false;
        }
    }

    /**
     * «Взят в работу»: дней без записей KPI (`taken_to_work_pause_days`);
     * настройки недоступны — умолчание схемы.
     */
    private async resolveTakenToWorkPauseDays(domain: string): Promise<number> {
        const fallback = getPortalAppDefaults(
            EnumPortalAppCode.eventSales,
        ).takenToWorkPauseDays;
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            const value = Number(settings.takenToWorkPauseDays);
            return Number.isFinite(value) && value >= 0 ? value : fallback;
        } catch (error) {
            this.logger.warn(
                `[deferred] настройки ${domain} недоступны — «Взят в работу» ` +
                    `с паузой ${fallback} дней (${(error as Error).message})`,
            );
            return fallback;
        }
    }

    /**
     * Название новой основной по клиенту (`base_deal_title_assign`);
     * настройки недоступны — как по умолчанию (называем по клиенту).
     */
    private async resolveBaseDealTitleAssign(domain: string): Promise<boolean> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return settings.baseDealTitleAssign !== false;
        } catch (error) {
            this.logger.warn(
                `[deferred] настройки ${domain} недоступны — название основной ` +
                    `по клиенту (${(error as Error).message})`,
            );
            return true;
        }
    }

    /**
     * Определения полей-связей лида: формат crm-значения зависит от числа
     * разрешённых типов (один → голый id, несколько → `D_123`). Нужны шагу
     * `lead-request-sync` — без них связь продажи молча не сохранится.
     * Поле не установлено — не запрашиваем.
     */
    async leadLinkDefinitions(
        domain: string,
        bitrix: BitrixService,
        portal: PortalModel,
    ): Promise<LeadUfDefinitions> {
        const names = [PBX_SALES_EVENT_FIELD_CODES.to_sale_deal]
            .map(code => {
                const field = portal.getEntityFieldByCode('lead', code);
                return field ? portal.getFieldBitrixId(field) : null;
            })
            .filter((name): name is string => !!name);
        return this.ufDefinitions.resolve(domain, bitrix, names);
    }

    /**
     * Классы поведения полей карточки — одним чтением настроек: модель
     * полей собирается заново в каждой роли сделки (pres/xo/база/ТМЦ).
     */
    private async resolveFieldPolicySettings(
        domain: string,
    ): Promise<EventFieldPolicySettings> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return {
                calculatedNextEvent: Boolean(settings.withCalculatedNextEvent),
                resetOnFinal: Boolean(settings.withFinalFieldsReset),
            };
        } catch (error) {
            this.logger.warn(
                `[deferred] настройки ${domain} недоступны — политики полей ` +
                    `на дефолтах схемы (${(error as Error).message})`,
            );
            return DEFAULT_FIELD_POLICY_SETTINGS;
        }
    }
}
