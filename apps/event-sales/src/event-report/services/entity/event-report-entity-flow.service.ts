import { Logger } from '@nestjs/common';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { EventReportContext } from '../context/event-report.context';
import {
    EDealRole,
    EventReportEntityFieldsModel,
} from './event-report-entity-fields.model';
import { EventReportCompanyBackfillModel } from './event-report-company-backfill.model';
import {
    EventReportContactFieldsModel,
    resolveEventContacts,
} from './event-report-contact-fields.model';
import { EEventReportEntityType } from '../init/event-report-init.types';
import { isClosedLaunchDealEntity } from '../init/closed-launch-base-deal';
import { BaseDealUpdate } from '../deal/base-deal-update/base-deal-update.types';
import { baseDealSurveyFields } from '../deal/base-deal-update/base-deal-survey-fields';

/**
 * Ставит в batch `update` сущности-ВЛАДЕЛЬЦА (company / lead) с уже
 * собранными UF_CRM_*-полями из {@link EventReportEntityFieldsModel}.
 *
 * Сделка-владелец (отчёт из сделки без компании) в пачку НЕ кладётся, а
 * копится в {@link pendingDealUpdate}: её пишет BaseDealUpdateWriter после
 * основной пачки, с урезанными повторами. На переполненной строке сделки
 * ошибка базы иначе откатывала бы весь отчёт, и повтор падал бы так же.
 *
 * Плюс две команды, которые от владельца НЕ зависят и потому живут
 * отдельно: бэкфилл ручных полей компании с базовой сделки и зеркало
 * анкеты «5К/Хвост» в лид (владельцем лид при живой компании не бывает
 * никогда, а анкету обязан получать — как у легаси-ручки).
 *
 * Не @Injectable — создаётся через `new` рядом с конкретным {@link BitrixService}
 * (см. CLAUDE.md, race condition).
 */
export class EventReportEntityFlowService {
    private readonly logger = new Logger(EventReportEntityFlowService.name);
    private pending: BaseDealUpdate | null = null;

    constructor(
        private readonly bitrix: BitrixService,
        private readonly portal: PortalModel,
    ) {}

    /** Обновление сделки-владельца, собранное `queue`; null — нечего. */
    get pendingDealUpdate(): BaseDealUpdate | null {
        return this.pending;
    }

    queue(ctx: EventReportContext): void {
        this.queueCompanyBackfill(ctx);
        this.queueContacts(ctx);
        this.queueLeadSurveyMirror(ctx);
        if (!ctx.entityId) {
            this.logger.warn('entity-flow: skipped — no entityId');
            return;
        }
        if (ctx.entityType === EEventReportEntityType.COMPANY && !ctx.company) {
            this.logger.warn('entity-flow: company entity not loaded');
            return;
        }
        if (ctx.entityType === EEventReportEntityType.LEAD && !ctx.lead) {
            this.logger.warn('entity-flow: lead entity not loaded');
            return;
        }
        if (ctx.entityType === EEventReportEntityType.DEAL && !ctx.ownerDeal) {
            this.logger.warn('entity-flow: owner deal not loaded');
            return;
        }
        if (isClosedLaunchDealEntity(ctx)) {
            // Поля отчёта пишет новая основная сделка (SalesBaseDealService).
            this.logger.log(
                `entity-flow: сделка #${ctx.entityId} остаётся закрытой — её поля не трогаем`,
            );
            return;
        }

        const model = new EventReportEntityFieldsModel(
            this.portal,
            ctx,
            ctx.entityType,
            // Владелец-сделка читает свои текущие multiple-поля из себя же;
            // роль base — это «корневая» сделка контекста.
            ctx.entityType === EEventReportEntityType.DEAL
                ? {
                      deal: ctx.ownerDeal as Record<string, unknown> | null,
                      role: EDealRole.BASE,
                  }
                : null,
        );
        const fields = model.toFields();
        if (Object.keys(fields).length === 0) {
            return;
        }

        const cmd = `update_entity_${ctx.entityType}_${ctx.entityId}`;
        // UF_CRM_* поля динамические по порталу — типы IBXCompany/IBXLead их
        // не описывают, поэтому маппинг приводится к unknown.
        if (ctx.entityType === EEventReportEntityType.COMPANY) {
            this.bitrix.batch.company.update(
                cmd,
                ctx.entityId,
                fields as unknown as Parameters<
                    typeof this.bitrix.batch.company.update
                >[2],
            );
        } else if (ctx.entityType === EEventReportEntityType.DEAL) {
            const dealFields = fields as unknown as BaseDealUpdate['fields'];
            this.pending = {
                dealId: Number(ctx.entityId),
                fields: dealFields,
                survey: baseDealSurveyFields(this.portal, dealFields),
            };
        } else {
            this.bitrix.batch.lead.update(
                cmd,
                ctx.entityId,
                fields as unknown as Parameters<
                    typeof this.bitrix.batch.lead.update
                >[2],
            );
        }
    }

    /**
     * Анкета «5К/Хвост» из payload — В ЛИД, когда владелец отчёта не он.
     *
     * Основной update выше строится РОВНО ОДИН, для `ctx.entityType`, а
     * владельцем при живой компании всегда становится компания
     * (`resolveEntity`). Без этой команды у обычного клиента «компания +
     * заявка» ответы не попадали в лид ни разу — состав нового пути был уже,
     * чем у легаси-ручки /presentation-survey, которая писала весь состав в
     * `targets.leadId` независимо от владельца.
     *
     * Отдельной batch-командой и только анкета
     * (`toPresentationSurveyFields`): лид здесь не «вторая сущность-владелец»
     * — счётчики, штампы и история отчёта остаются делом владельца.
     * Владелец-лид зеркала не получает: его анкету уже несёт основной update.
     */
    private queueLeadSurveyMirror(ctx: EventReportContext): void {
        if (ctx.entityType === EEventReportEntityType.LEAD) return;
        const leadId = Number(ctx.lead?.ID ?? 0);
        if (!Number.isFinite(leadId) || leadId <= 0) return;

        const fields = new EventReportEntityFieldsModel(
            this.portal,
            ctx,
            EEventReportEntityType.LEAD,
        ).toPresentationSurveyFields();
        if (!Object.keys(fields).length) return;

        this.bitrix.batch.lead.update(
            `survey_lead_${leadId}`,
            leadId,
            fields as unknown as Parameters<
                typeof this.bitrix.batch.lead.update
            >[2],
        );
    }

    /**
     * Автозаполнение пустых РУЧНЫХ полей компании с базовой сделки (вопрос
     * владельца №6: работали со сделкой без компании, потом привязали
     * компанию — её поля пусты, а данные уже собраны на сделке).
     * Отдельная batch-команда: она не зависит от того, кто владелец отчёта,
     * и не смешивается с основным update сущности.
     */
    private queueCompanyBackfill(ctx: EventReportContext): void {
        // Режим ТМЦ: «основная» сделка контекста — ТМЦ-сделка, источником
        // ручных полей компании она не бывает (в легаси ТМЦ бэкфилла нет).
        if (ctx.isTmcMode) return;
        const company = ctx.company as Record<string, unknown> | null;
        const deal = ctx.currentBaseDeal as Record<string, unknown> | null;
        if (!company || !deal) return;
        const companyId = Number(company.ID);
        if (!Number.isFinite(companyId) || companyId <= 0) return;

        const fields = new EventReportCompanyBackfillModel(
            this.portal,
            company,
            deal,
        ).toFields();
        if (!Object.keys(fields).length) return;

        /*
         * `deal` типизирован как Record<string, unknown> (сырой ответ CRM),
         * поэтому ID нельзя подставлять в шаблон напрямую. Сужаем по typeof:
         * Битрикс отдаёт ID строкой, локально он иногда число — обе формы
         * печатаются ровно как прежде. Иная форма (её здесь не бывает) даст
         * пустое место в строке лога вместо `[object Object]` — на поведение
         * бэкфилла это не влияет, строка только диагностическая.
         */
        const dealIdText =
            typeof deal.ID === 'string' || typeof deal.ID === 'number'
                ? String(deal.ID)
                : '';
        this.logger.log(
            `entity-flow: бэкфилл компании ${companyId} со сделки ` +
                `${dealIdText}: ${Object.keys(fields).join(', ')}`,
        );
        this.bitrix.batch.company.update(
            `backfill_company_${companyId}`,
            companyId,
            fields as unknown as Parameters<
                typeof this.bitrix.batch.company.update
            >[2],
        );
    }

    /**
     * Поля КОНТАКТОВ события — по команде на человека.
     *
     * Разговор идёт с человеком, а отчёт писался только в компанию, лид и
     * сделки. Контакт отчёта получает факты разговора (история, ответы
     * презентации, возражение, дата покупки, отказ), контакт плана — историю
     * и ось следующего звонка; один человек в обеих ролях — одна команда.
     * Состав и источники — в {@link EventReportContactFieldsModel}.
     *
     * Сделка при этом пишется В ЛЮБОМ СЛУЧАЕ основным update: контакт —
     * дополнительная копия, а не замена. Отдельные batch-команды: они не
     * зависят от того, кто владелец отчёта, и не смешиваются с его update.
     */
    private queueContacts(ctx: EventReportContext): void {
        for (const { contact, roles } of resolveEventContacts(ctx)) {
            const contactId = Number(contact.ID);
            const fields = new EventReportContactFieldsModel(
                this.portal,
                ctx,
                contact,
                roles,
            ).toFields();
            if (!Object.keys(fields).length) continue;

            this.logger.log(
                `entity-flow: контакт ${contactId} (${[...roles].join('+')}): ` +
                    Object.keys(fields).join(', '),
            );
            this.bitrix.batch.contact.update(
                `update_contact_${contactId}`,
                contactId,
                fields as unknown as Parameters<
                    typeof this.bitrix.batch.contact.update
                >[2],
            );
        }
    }
}
