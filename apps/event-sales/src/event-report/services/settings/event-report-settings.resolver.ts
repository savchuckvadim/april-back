import { Injectable, Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    EventTagDefinition,
    getPortalAppDefaults,
    parseEventTags,
    parseUserIds,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    NO_REPORT_TAKEOVER,
    parseProtectFromStage,
    ReportTakeoverSettings,
} from '../takeover/takeover.settings';
import {
    DEFAULT_FIELD_POLICY_SETTINGS,
    DEFAULT_STAGE_RULE_SETTINGS,
    EventFieldPolicySettings,
    EventStageRuleSettings,
} from '../entity/field-policy';
import {
    DEFAULT_POST_FAIL_SETTINGS,
    EventPostFailSettings,
} from '../post-fail/post-fail.settings';

/**
 * Настройки портала, которые читает отчёт менеджера, — одним сервисом на
 * оба потока (отдел продаж и ТМЦ).
 *
 * Правило деградации у каждого чтения своё и описано у метода: политики
 * полей и стадий при недоступных настройках работают на ДЕФОЛТАХ СХЕМЫ
 * (дефолт и есть штатное поведение, упавший Redis не повод писать в
 * карточку заведомо врущие даты), а чек-листы задач и пост-отказ считаются
 * ВЫКЛЮЧЕННЫМИ (их включение меняет вид задач и владельца компании у всех
 * менеджеров — «по умолчанию выключено» здесь осознанная страховка).
 *
 * Инстанса bitrix у сервиса нет: читаются только настройки по домену.
 */
@Injectable()
export class EventReportSettingsResolver {
    private readonly logger = new Logger(EventReportSettingsResolver.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    /** Гейт чек-листов задач (`task_checklist_enabled`, по умолчанию ВЫКЛ). */
    async taskChecklistEnabled(domain: string): Promise<boolean> {
        const settings = await this.read(domain, 'чек-листы задач выключены');
        return Boolean(settings?.withTaskChecklist);
    }

    /** Классы поведения полей карточки (ось следующего события, сброс на финале). */
    async fieldPolicy(domain: string): Promise<EventFieldPolicySettings> {
        const settings = await this.read(
            domain,
            'политики полей на дефолтах схемы',
        );
        if (!settings) return DEFAULT_FIELD_POLICY_SETTINGS;
        return {
            calculatedNextEvent: Boolean(settings.withCalculatedNextEvent),
            resetOnFinal: Boolean(settings.withFinalFieldsReset),
        };
    }

    /** Правила стадий основной воронки (`refine_stage_on_plan_enabled`). */
    async stageRule(domain: string): Promise<EventStageRuleSettings> {
        const settings = await this.read(
            domain,
            'правила стадий на дефолтах схемы',
        );
        if (!settings) return DEFAULT_STAGE_RULE_SETTINGS;
        return {
            refineStageOnPlan: Boolean(settings.withRefineStageOnPlan),
        };
    }

    /**
     * Пост-отказ: включён ли, кому передать компанию, в какое строковое
     * поле компании писать дату.
     */
    async postFail(domain: string): Promise<EventPostFailSettings> {
        const settings = await this.read(
            domain,
            'пост-отказ на дефолтах схемы',
        );
        if (!settings) return DEFAULT_POST_FAIL_SETTINGS;
        const assignUserId = Number(settings.postFailAssignUserId);
        const dateTextField = settings.postFailCompanyDateTextField;
        return {
            enabled: Boolean(settings.withPostFail),
            assignUserId:
                Number.isInteger(assignUserId) && assignUserId > 0
                    ? assignUserId
                    : 0,
            companyDateTextField:
                typeof dateTextField === 'string' ? dateTextField.trim() : '',
        };
    }

    /**
     * «ОП Текущая история работы» в формате старого приложения
     * (`with_op_history_legacy`). Настройки недоступны — новый формат.
     */
    async opHistoryLegacy(domain: string): Promise<boolean> {
        const settings = await this.read(
            domain,
            'история op_history в новом формате',
        );
        return Boolean(settings?.withOpHistoryLegacy);
    }

    /**
     * Перехват клиента отчётом: боты обзвона (`xo_start_bot_user_ids`) и
     * группа `report_takeover_*`. Настройки недоступны — перехвата нет,
     * отчёт работает по правилу «чужое не трогаем» (25.08).
     */
    async takeoverSettings(domain: string): Promise<ReportTakeoverSettings> {
        const settings = await this.read(domain, 'перехвата клиента нет');
        if (!settings) return NO_REPORT_TAKEOVER;
        const bots = settings.xoStartBotUserIds;
        return {
            botOwnerIds: parseUserIds(typeof bots === 'string' ? bots : ''),
            force: settings.reportTakeoverForce === true,
            confirm: settings.reportTakeoverConfirm !== false,
            notifyPrevious: settings.reportTakeoverNotifyPrevious !== false,
            protectFromStage: parseProtectFromStage(
                settings.reportTakeoverProtectFromStage,
            ),
        };
    }

    /**
     * Название новой основной сделки по клиенту (`base_deal_title_assign`,
     * по умолчанию ВКЛ). Настройки недоступны — как по умолчанию: название
     * по клиенту, как было до настройки.
     */
    async baseDealTitleAssign(domain: string): Promise<boolean> {
        const settings = await this.read(
            domain,
            'название основной по клиенту (по умолчанию)',
        );
        return settings?.baseDealTitleAssign !== false;
    }

    /**
     * Компания после отчёта переходит к ответственному работы
     * (`report_takeover_company_follows_work`, по умолчанию ВКЛ; выключают,
     * когда дела по клиенту ставят разные отделы — alfacentr 14.12.2026).
     * Настройки недоступны — как по умолчанию.
     */
    async companyFollowsWork(domain: string): Promise<boolean> {
        const settings = await this.read(
            domain,
            'компания к ответственному работы (по умолчанию)',
        );
        return settings?.reportTakeoverCompanyFollowsWork !== false;
    }

    /**
     * Закрытие лидов по итогу работы (`lead_closing_enabled`, решения
     * владельца 11–15.11.2026). Настройки недоступны — лиды не закрываются.
     */
    async leadClosingEnabled(domain: string): Promise<boolean> {
        const settings = await this.read(domain, 'лиды не закрываются');
        return settings?.leadClosingEnabled === true;
    }

    /**
     * Каталог признаков событий (`event_tags`, JSON). Настройки недоступны
     * или JSON битый — пустой каталог: отчёт уходит, ручные признаки
     * отбрасываются, автоматические пишутся.
     */
    async eventTags(domain: string): Promise<EventTagDefinition[]> {
        const settings = await this.read(
            domain,
            'признаки событий без каталога',
        );
        return parseEventTags(settings?.eventTags);
    }

    /**
     * Обязательный источник продажи (`require_sale_source`, по умолчанию
     * ВЫКЛ). Настройки недоступны — не обязателен: правка признаков не
     * должна вставать из-за упавшего сервиса настроек.
     */
    async requireSaleSource(domain: string): Promise<boolean> {
        const settings = await this.read(
            domain,
            'источник продажи не обязателен',
        );
        return settings?.requireSaleSource === true;
    }

    /**
     * Рубильник автопризнаков по истории клиента
     * (`kpi_history_signs_enabled`, по умолчанию ВЫКЛ): недоступные настройки
     * — выключено, история не читается.
     */
    async kpiHistorySignsEnabled(domain: string): Promise<boolean> {
        const settings = await this.read(
            domain,
            'автопризнаки по истории выключены',
        );
        return settings?.kpiHistorySignsEnabled === true;
    }

    /**
     * «Взят в работу»: дней без записей KPI, после которых компания снова
     * новая для менеджера (`taken_to_work_pause_days`, 0 — правило
     * выключено). Настройки недоступны или значение не число — умолчание
     * схемы.
     */
    async takenToWorkPauseDays(domain: string): Promise<number> {
        const fallback = getPortalAppDefaults(
            EnumPortalAppCode.eventSales,
        ).takenToWorkPauseDays;
        const settings = await this.read(
            domain,
            `«Взят в работу» с паузой ${fallback} дней`,
        );
        const value = Number(settings?.takenToWorkPauseDays);
        return Number.isFinite(value) && value >= 0 ? value : fallback;
    }

    /**
     * Чтение настроек приложения «Звонки»; недоступны — null и warning с
     * тем, на что это повлияло. Отчёт важнее настроек: падать здесь нельзя.
     */
    private async read(
        domain: string,
        consequence: string,
    ): Promise<Record<string, unknown> | null> {
        try {
            return (await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            )) as Record<string, unknown>;
        } catch (error) {
            this.logger.warn(
                `настройки ${domain} недоступны — ${consequence} ` +
                    `(${(error as Error).message})`,
            );
            return null;
        }
    }
}
