import { BitrixOwnerTypeId } from '@lib/bitrix';
import { toBatchSafeText } from '@lib/bitrix/consts/batch.consts';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { mergeTaskCrmBindings } from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import {
    appendDealHistory,
    clearDealAssignedAt,
    setDealAcceptedBy,
    stampDealAssignedAt,
} from '../../../../shared/lead-request/deal-work-timer.util';
import { IBatchGroupBuffer } from '../../../../shared/batch/batch-group-buffer.interface';
import { ResolvedLeadToWorkItem } from '../../dto/lead-to-work.dto';
import { LeadToWorkContext } from '../lead-to-work-context.service';
import { LeadToWorkStagePlan } from '../lead-to-work-stage.resolver';
import { IXoEventContext } from '../models/xo-event-entity.model';
import { queueDealContactLinks } from './deal-contact-links';
import { baseDealTitle } from '../../lib/base-deal-title';
import { companyWorkHistoryText } from '../../lib/company-work-join';
import { BxRow, LeadToWorkFlowBase } from './lead-to-work-flow.base';

/** Настройки портала, от которых зависит запись сделок. */
export interface DealFlowOptions {
    /**
     * `base_deal_title_assign`: называть НОВУЮ основную по клиенту; false —
     * поле TITLE не передаётся, сделку называет Битрикс.
     */
    assignBaseDealTitle: boolean;
}

/** Итог по одной сделке: ссылка для связей + ключ команды. */
export interface DealFlowResult {
    /** `123` (reuse) либо `$result[cmd]` (создание); null — сделки нет. */
    ref: string | null;
    cmd?: string;
}

/**
 * Сделки хука «лид → работа»: основная сделка ОП и ХО-сделка.
 *
 * Обе ветки идемпотентны: существующая сделка НЕ дублируется, а доводится
 * (связи графа, событийные поля, ответственный при передаче). Связи
 * `deal_from_lead_id` + `deal_joined_leads` пишутся на ЛЮБУЮ нашу сделку —
 * правило пользователя «у любой связанной сделки видно, из какого лида».
 */
export class DealFlowService extends LeadToWorkFlowBase {
    constructor(
        bitrix: BitrixService,
        portal: PortalModel,
        private readonly options: DealFlowOptions = {
            assignBaseDealTitle: true,
        },
    ) {
        super(bitrix, portal);
    }

    /**
     * Основная сделка ОП: reuse существующей либо создание новой.
     * Название — по клиенту (`baseDealTitle`), не по событию ХО, если
     * портал не выключил `base_deal_title_assign`; у существующей сделки
     * название не трогается.
     */
    queueBase(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
        plan: LeadToWorkStagePlan,
        companyRef: string | null,
        eventCtx: IXoEventContext | null,
        buffer: IBatchGroupBuffer,
    ): DealFlowResult {
        if (ctx.existingOurDeal) {
            const row = ctx.existingOurDeal as unknown as BxRow;
            const dealId = String(row.ID);
            const cmd = `lw_deal_upd_${item.leadId}`;
            const fields: BxRow = {
                ...this.dealLinkFields(
                    item.leadId,
                    row,
                    !!ctx.joinedToCompanyWork,
                ),
                ...this.eventFields(eventCtx, 'deal', row),
            };
            if (ctx.joinedToCompanyWork) {
                appendDealHistory(
                    this.portal,
                    fields,
                    row,
                    companyWorkHistoryText(item.leadId),
                );
            }
            if (companyRef && !this.text(row.COMPANY_ID)) {
                fields.COMPANY_ID = companyRef;
            }
            Object.assign(fields, this.moneyFields(ctx, row));
            /*
             * ХО ЗАБИРАЕТ клиента: сделка переходит новому ответственному,
             * таймер подтверждения стартует заново (todo2508: assigned_at
             * живёт и на сделке; снимает его принятие работы), а стадия
             * ОБНУЛЯЕТСЯ до холодной либо «Новой» — как решил stageMode.
             *
             * Стадия двигается ТОЛЬКО в ХО-ветке, и это разделение смысловое
             * (решение владельца 13.09.2026):
             *  - isXo=N — это ПЕРЕЕЗД лида в работу: клиент продолжает с той
             *    стадии, на которой стоял, обнулять чужой прогресс нельзя;
             *  - isXo=Y — это холодный старт из лида, ровно как классический
             *    ХО: прежняя работа обнуляется, клиент начинает заново.
             *
             * Закрытую сделку сюда не пускает DealConsolidationService
             * (pickMain берёт только открытые), поэтому «оживить» выигранную
             * сделку этим нельзя.
             */
            if (item.isXo === 'Y') {
                Object.assign(
                    fields,
                    this.responsibleFields('deal', item.responsible),
                );
                if (plan.dealStageId) {
                    fields.STAGE_ID = plan.dealStageId;
                }
                this.stampWaiting(item, fields);
            } else if (item.stageMode !== 'from_lead' && plan.dealStageId) {
                /*
                 * Переезд стадию не трогает — но если робот явно просил
                 * cold/new, он вправе знать, что просьба не выполнена.
                 * Молчание здесь уже приводило к «передал stageMode=new, а
                 * сделка осталась в Переговорах».
                 */
                this.logger.warn(
                    `[deal] лид ${item.leadId}: stageMode=${item.stageMode} ` +
                        'проигнорирован — существующая сделка ' +
                        `${dealId} при isXo=N стадию не меняет`,
                );
            }
            buffer.queue(() =>
                this.bitrix.batch.deal.update(
                    cmd,
                    Number(dealId),
                    fields as never,
                ),
            );
            this.queueLeadLink(buffer, fields, dealId, cmd);
            // Контакты лида — привязками в той же группе, набор сделки не
            // перезаписываем: CONTACT_IDS get/list не отдают (deal-contact-links).
            queueDealContactLinks(this.bitrix, buffer, {
                dealId: Number(dealId),
                contactIds: ctx.contactIds,
                cmdPrefix: `${cmd}_ct`,
            });
            return { ref: dealId, cmd };
        }

        const cmd = `lw_deal_${item.leadId}`;
        const fields: BxRow = {
            ...(this.options.assignBaseDealTitle
                ? {
                      TITLE: toBatchSafeText(
                          baseDealTitle({
                              company: ctx.company as unknown as BxRow | null,
                              lead: ctx.lead as unknown as BxRow | null,
                              leadId: item.leadId,
                          }),
                      ),
                  }
                : {}),
            CATEGORY_ID: plan.dealCategoryId,
            ...this.responsibleFields('deal', item.responsible),
            ...this.dealLinkFields(item.leadId, null),
            ...this.eventFields(eventCtx, 'deal', null),
        };
        if (plan.dealStageId) fields.STAGE_ID = plan.dealStageId;
        if (companyRef) fields.COMPANY_ID = companyRef;
        // Новая сделка из ХО-лида ждёт подтверждения ответственным —
        // тот же таймер, что при передаче работы (todo2508); адресный ХО
        // подтверждения не ждёт (см. stampWaiting).
        if (item.isXo === 'Y') this.stampWaiting(item, fields);
        /*
         * Контакты лида переезжают на сделку целиком: главный — в
         * CONTACT_ID (по нему Битрикс показывает «контакт сделки»),
         * все — в CONTACT_IDS. Иначе при переходе в работу терялись бы
         * телефоны, по которым и звонят.
         */
        if (ctx.contactIds.length) {
            fields.CONTACT_ID = String(ctx.contactIds[0]);
            fields.CONTACT_IDS = ctx.contactIds;
        }
        Object.assign(fields, this.moneyFields(ctx, null));

        buffer.queue(() => this.bitrix.batch.deal.set(cmd, fields as never));
        this.queueLeadLink(buffer, fields, `$result[${cmd}]`, cmd);
        return { ref: `$result[${cmd}]`, cmd };
    }

    /**
     * СУММА лида → сделка (решение владельца 15.09.2026, массовый
     * перенос: «давай сумму хотя бы если есть — переносим»).
     *
     * `IS_MANUAL_OPPORTUNITY: Y` обязателен: без него Битрикс пересчитает
     * OPPORTUNITY из товарных строк — и как только строки на сделке
     * появятся (руками менеджера или следующим этапом переноса), сумма,
     * ради которой всё делалось, обнулится. Тот же приём применён в
     * sales-base-deal.service для продажи.
     *
     * Валюта переносится вместе с суммой: без неё Битрикс возьмёт
     * валюту портала по умолчанию, и цифра поменяет смысл.
     *
     * У СУЩЕСТВУЮЩЕЙ сделки сумма перезаписывается ТОЛЬКО если она
     * пуста: там уже могла быть цифра, которую посчитал менеджер, и
     * затирать её лидом нельзя.
     */
    private moneyFields(ctx: LeadToWorkContext, dealRow: BxRow | null): BxRow {
        const lead = ctx.lead as unknown as BxRow | null;
        const amount = Number(lead?.OPPORTUNITY ?? 0);
        if (!Number.isFinite(amount) || amount <= 0) return {};
        if (dealRow && Number(dealRow.OPPORTUNITY ?? 0) > 0) return {};

        const fields: BxRow = {
            OPPORTUNITY: String(amount),
            IS_MANUAL_OPPORTUNITY: 'Y',
        };
        const currency = this.text(lead?.CURRENCY_ID);
        if (currency) fields.CURRENCY_ID = currency;
        return fields;
    }

    /**
     * Ожидание подтверждения на сделке — или его отсутствие.
     *
     * Круг: сотрудник обязан подтвердить, что берёт заявку, — ставим таймер
     * (SLA считает от него). Адресный ХО: сотрудника назвали явно, заявка
     * считается принятой им сразу — таймер снимаем и пишем «кто принял»,
     * ровно как делает кнопка «принять» (решение владельца 18–21.09.2026).
     */
    private stampWaiting(item: ResolvedLeadToWorkItem, fields: BxRow): void {
        if (item.addressed) {
            clearDealAssignedAt(this.portal, fields);
            setDealAcceptedBy(this.portal, fields, item.responsible);
            return;
        }
        stampDealAssignedAt(this.portal, fields, this.portal.getTimezone());
    }

    /**
     * ХО-сделка (только isXo=Y). Повторный ХО существующую сделку не
     * плодит, а ПЕРЕДАЁТ новому ответственному; смежные сделки не
     * закрываются — это делает инвариант «одна пара» до записи.
     */
    queueXo(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
        plan: LeadToWorkStagePlan,
        xoTitle: string,
        companyRef: string | null,
        eventCtx: IXoEventContext | null,
        buffer: IBatchGroupBuffer,
        baseDealRef: string | null,
    ): DealFlowResult {
        if (item.isXo !== 'Y') return { ref: null };

        if (ctx.existingXoDeal) {
            const row = ctx.existingXoDeal as unknown as BxRow;
            const xoId = String(row.ID);
            const cmd = `lw_xo_upd_${item.leadId}`;
            const fields: BxRow = {
                ...this.responsibleFields('deal', item.responsible),
                ...this.dealLinkFields(item.leadId, row),
                ...this.baseDealLink(baseDealRef),
                ...this.eventFields(eventCtx, 'deal', row),
            };
            buffer.queue(() =>
                this.bitrix.batch.deal.update(
                    cmd,
                    Number(xoId),
                    fields as never,
                ),
            );
            this.queueLeadLink(buffer, fields, xoId, cmd);
            return { ref: xoId, cmd };
        }

        if (!plan.xoCategoryId) return { ref: null };
        const cmd = `lw_xo_${item.leadId}`;
        const fields: BxRow = {
            TITLE: toBatchSafeText(xoTitle),
            CATEGORY_ID: plan.xoCategoryId,
            ...this.responsibleFields('deal', item.responsible),
            ...this.dealLinkFields(item.leadId, null),
            ...this.baseDealLink(baseDealRef),
            // Событийные поля обзвона — как у ХО-сделки классического хука.
            ...this.eventFields(eventCtx, 'deal', null),
        };
        if (plan.xoStageId) fields.STAGE_ID = plan.xoStageId;
        if (companyRef) fields.COMPANY_ID = companyRef;
        // ХО-сделка — та же работа: контакты лида нужны и в ней (по ним звонят).
        if (ctx.contactIds.length) {
            fields.CONTACT_ID = String(ctx.contactIds[0]);
            fields.CONTACT_IDS = ctx.contactIds;
        }
        buffer.queue(() => this.bitrix.batch.deal.set(cmd, fields as never));
        this.queueLeadLink(buffer, fields, `$result[${cmd}]`, cmd);
        return { ref: `$result[${cmd}]`, cmd };
    }

    /**
     * ПОВТОРНАЯ ЗАЯВКА → существующая основная сделка клиента (28.09.2026).
     *
     * Узкая запись — НЕ queueBase: консолидацию не зовём (она закрыла бы
     * «лишние» открытые сделки клиента), событийные поля ХО не пишем
     * (обзвон ведёт задача). Что делается:
     *  - лид — в `deal_joined_leads` (union), первоисточник не трогаем;
     *  - контакты лида — привязками crm.deal.contact.add, не CONTACT_IDS:
     *    набор сделки не перезаписывается (queueDealContactLinks);
     *  - стадия → «Новая» (сотрудник обязан принять), а ПРЕЖНЯЯ стадия —
     *    в `op_return_stage`: принятие вернёт сделку туда же, а не в
     *    «Холодную». Уже заполненное поле не перетираем — там стадия,
     *    с которой сделку увела ПЕРВАЯ непринятая повторная заявка;
     *  - ответственный — если сменился (владелец уволен → круг);
     *  - таймер подтверждения и запись в историю сделки.
     */
    queueJoinBase(
        item: ResolvedLeadToWorkItem,
        ctx: LeadToWorkContext,
        main: BxRow,
        historyText: string,
        buffer: IBatchGroupBuffer,
    ): DealFlowResult {
        const dealId = Number(main.ID);
        const cmd = `lw_deal_join_${item.leadId}`;
        const fields: BxRow = {
            ...this.dealLinkFields(item.leadId, main, true),
        };

        const newStageId = this.salesStageId('sales_new');
        const currentStage = this.text(main.STAGE_ID);
        const returnName = this.dealFieldName(
            PBX_SALES_EVENT_FIELD_CODES.op_return_stage,
        );
        if (newStageId && currentStage !== newStageId) {
            if (returnName) {
                if (!this.text(main[returnName]) && currentStage) {
                    fields[returnName] = currentStage;
                }
                fields.STAGE_ID = newStageId;
            } else {
                // Некуда запомнить стадию — «Оплату» в «Новую» не уводим.
                this.logger.warn(
                    `[join] сделка ${dealId}: поле op_return_stage не установлено — стадия оставлена ${currentStage}`,
                );
            }
        }

        if (this.text(main.ASSIGNED_BY_ID) !== String(item.responsible)) {
            Object.assign(
                fields,
                this.responsibleFields('deal', item.responsible),
            );
        }
        this.stampWaiting(item, fields);
        appendDealHistory(this.portal, fields, main, historyText);

        buffer.queue(() =>
            this.bitrix.batch.deal.update(cmd, dealId, fields as never),
        );
        queueDealContactLinks(this.bitrix, buffer, {
            dealId,
            contactIds: ctx.contactIds,
            cmdPrefix: `${cmd}_ct`,
        });
        return { ref: String(dealId), cmd };
    }

    /** STAGE_ID стадии воронки ОП по коду; нет — null. */
    private salesStageId(code: string): string | null {
        const category = this.portal.getDealCategoryByCode(
            PbxDealCategoryCodeEnum.sales_base,
        );
        const stage = category?.stages.find(item => item.code === code);
        return category && stage
            ? `C${category.bitrixId}:${stage.bitrixId}`
            : null;
    }

    /**
     * Ссылка ХО-сделки на КОРНЕВУЮ основную (`to_base_sales`).
     *
     * Без неё пара «основная ↔ ХО» существует только на словах: сборщик
     * связей ищет ХО-работу клиента именно по этому полю, а менеджер не
     * видит в карточке обзвона, к какой продаже тот относится. Классический
     * ХО-хук поле пишет всегда — здесь его просто забыли, и связь молча
     * не появлялась (сделка 25543, 13.09.2026).
     *
     * ССЫЛКА В BATCH. Значением идёт либо реальный id уже существующей
     * основной, либо токен `$result[lw_deal_…]` сделки, создаваемой в ЭТОМ
     * ЖЕ батче — Битрикс подставляет токен и в UF-поле. Готовое значение
     * приходит из `queueBase`, здесь его не собирают заново.
     *
     * Формат — голый id, как в классическом ХО-хуке (ColdDealFlowService):
     * поле разрешает единственный тип DEAL. Разрешай оно несколько,
     * понадобился бы префикс `D_`, и Битрикс молча не сохранил бы
     * значение, не ругнувшись.
     */
    private baseDealLink(baseDealRef: string | null): BxRow {
        if (!baseDealRef) return {};
        const name = this.dealFieldName(
            PBX_SALES_EVENT_FIELD_CODES.to_base_sales,
        );
        return name ? { [name]: baseDealRef } : {};
    }

    /**
     * Наши поля-связи, обязательные для ЛЮБОЙ связанной сделки (основной И
     * ХО): deal_from_lead_id = лид-первоисточник, deal_joined_leads = union
     * с текущим значением сделки. Отсутствующее на портале поле — скип.
     *
     * Плюс ШТАТНОЕ поле `LEAD_ID`: по нему Битрикс сам рисует связь с лидом
     * в карточке сделки (без него наши UF-связи видит только приложение).
     * У существующей сделки не перетираем: там может стоять лид штатной
     * конвертации, и он первичнее нашего.
     *
     * ПОВТОРНАЯ ЗАЯВКА первоисточником не становится (01.10.2026): ни при
     * присоединении (`joining`), ни при повторном прогоне (лид уже среди
     * присоединённых, штатный лид сделки другой) — иначе SLA и карточка
     * заявки не узнали бы повтор (ожидание ×3, «повторное обращение»).
     */
    /**
     * Штатный «Лид» сделки (LEAD_ID — вкладка «Связи» лида). В crm.deal.add/
     * update поле только для чтения и молча отбрасывается (garant 13.11.2026:
     * из 12 836 сделок перевода оно стояло у одной), поэтому вынимаем его из
     * полей сделки и пишем crm.item.update (`leadId`) той же группой — после
     * команды сделки (новая — по `$result[cmd]`). Вызывать сразу после
     * постановки команды сделки: та отправится без LEAD_ID.
     */
    private queueLeadLink(
        buffer: IBatchGroupBuffer,
        fields: BxRow,
        dealRef: string,
        cmd: string,
    ): void {
        const leadId = Number(this.text(fields.LEAD_ID) ?? 0);
        delete fields.LEAD_ID;
        if (!leadId) return;
        buffer.queue(() =>
            this.bitrix.batch.item.update(
                `${cmd}_lead`,
                dealRef,
                BitrixOwnerTypeId.DEAL,
                { leadId },
            ),
        );
    }

    private dealLinkFields(
        leadId: number,
        existingRow: BxRow | null,
        joining = false,
    ): BxRow {
        const fields: BxRow = {};
        const joinedName = this.dealFieldName(
            PBX_SALES_EVENT_FIELD_CODES.deal_joined_leads,
        );
        const joined =
            existingRow && joinedName
                ? this.refList(existingRow[joinedName])
                : [];
        const joinedElsewhere =
            joined.some(ref => ref === `L_${leadId}` || ref === `${leadId}`) &&
            this.text(existingRow?.LEAD_ID) !== String(leadId);
        const asSource = !joining && !joinedElsewhere;
        if (asSource && !(existingRow && this.text(existingRow.LEAD_ID))) {
            fields.LEAD_ID = String(leadId);
        }
        const fromLeadName = this.dealFieldName(
            PBX_SALES_EVENT_FIELD_CODES.deal_from_lead_id,
        );
        /*
         * ЛИД-ПЕРВОИСТОЧНИК НЕ ПЕРЕТИРАЕТСЯ (решение владельца 28.09.2026):
         * у сделки он один навсегда, а каждый следующий лид клиента — в
         * `deal_joined_leads`. Раньше повторный прогон (SLA-передача,
         * повторная заявка) молча подменял первоисточник свежим лидом, и
         * «из какого лида создана сделка» переставало быть правдой.
         */
        if (
            asSource &&
            fromLeadName &&
            !(existingRow && this.text(existingRow[fromLeadName]))
        ) {
            fields[fromLeadName] = `L_${leadId}`;
        }
        if (joinedName) {
            fields[joinedName] = mergeTaskCrmBindings(joined, [`L_${leadId}`]);
        }
        return fields;
    }
}
