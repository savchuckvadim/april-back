import { Injectable, Logger } from '@nestjs/common';
import { PBXService } from '@/modules/pbx/pbx.service';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PBX_SALES_EVENT_FIELD_CODES } from '@lib/portal-lib/pbx';
import {
    LeadUfDefinitions,
    LeadUfDefinitionsService,
} from '../../shared/portal-fields';
import { EventSalesFlowDto } from '../dto/event-sale-flow/event-sales-flow.dto';
import { EventReportInitService } from '../services/init/event-report-init.service';
import {
    EEventReportFlowStrategy,
    EventReportContext,
} from '../services/context/event-report.context';
import { EventReportEntityFlowService } from '../services/entity/event-report-entity-flow.service';
import { EventReportDealFlowService } from '../services/deal/event-report-deal-flow.service';
import { EventReportTaskFlowService } from '../services/task/event-report-task-flow.service';
import { EventReportKpiFlowService } from '../services/kpi-list/event-report-kpi-flow.service';
import { resolveEventReportKpiSigns } from '../services/kpi-list/event-report-kpi-signs';
import { EventReportKpiHistorySignsService } from '../services/kpi-list/history/kpi-history-signs.service';
import { EventReportPostFailService } from '../services/post-fail/event-report-post-fail.service';
import { opHistoryLegacyAuthor } from '../services/entity/op-history-legacy.util';
import { EventReportSettingsResolver } from '../services/settings/event-report-settings.resolver';
import { EventReportLeadRelationService } from '../services/lead/event-report-lead-relation.service';
import {
    EventReportLeadClosingService,
    resolveReportBaseDealId,
} from '../services/lead/event-report-lead-closing.service';
import { SET_BASE_DEAL_CMD } from '../services/deal/sales-base-deal.service';
import { BaseDealUpdateWriter } from '../services/deal/base-deal-update/base-deal-update.writer';
import { findBatchResult } from '../../shared/bitrix/prepare-batch-results.util';
import { EventReportLeadRequestSyncService } from '../services/lead/event-report-lead-request-sync.service';
import { EventReportReturnToTmcService } from '../services/return-to-tmc/event-report-return-to-tmc.service';
import { EventReportTimelineService } from '../services/timeline/event-report-timeline.service';
import { BaseDealContinuityNotice } from '../services/deal/base-deal-continuity.notice';
import { BaseDealTakeoverNotice } from '../services/deal/base-deal-takeover.notice';
import { ClientTakeoverFlowService } from '../services/takeover/client-takeover.flow';
import { TakeoverSmartsResolver } from '../services/takeover/takeover-smarts.resolver';
import { takeoverOptionsFor } from '../services/takeover/takeover.settings';
import { EventReportBatch } from '../lib/event-report-batch';
import { EventReportPostFlowService } from '../services/post-flow/event-report-post-flow.service';
import { EventReportActingManagerService } from '../services/acting-manager/event-report-acting-manager.service';
import { StagePredictDealsCache } from '../services/stage-predict/stage-predict-deals.cache';

/**
 * Оркестратор event-report flow.
 *
 * Шаги:
 *  1. `PBXService.init(domain)` — получить инстанс bitrix + portal.
 *  2. `EventReportInitService.loadContext` — один HTTP-batch:
 *     company/lead, deals по 4 категориям, task, lead, контакты.
 *  3. Сконструировать {@link EventReportContext} (все флаги).
 *  4. Прогнать flow-сервисы (entity → deal → task → kpi → presentation list →
 *     post-fail → lead → return-to-tmc → timeline) — каждый просто queue'ит
 *     команды в `bitrix.batch.*`.
 *  5. Одна строгая отправка ({@link EventReportBatch}) — одним HTTP-вызовом
 *     (рассчитываем на ≤50 команд). Битрикс её не принял — исключение:
 *     хвост не выполняется, операция падает, отчёт можно отправить заново.
 */
@Injectable()
export class EventReportUseCase {
    private readonly logger = new Logger(EventReportUseCase.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly initService: EventReportInitService,
        private readonly ufDefinitions: LeadUfDefinitionsService,
        // Настройки портала, которые читает отчёт (Redis-кэш 300 с):
        // политики полей, правила стадий, пост-отказ, чек-листы задач.
        private readonly settings: EventReportSettingsResolver,
        // Всё, что происходит ПОСЛЕ основного батча: анкеты, id план-задачи
        // из ответа батча и постановка сайд-очередей.
        private readonly postFlow: EventReportPostFlowService,
        // Режим руководителя: проверка пометки и уведомление сотруднику.
        private readonly actingManager: EventReportActingManagerService,
        // Предикт стадии держит сделки клиента в коротком кэше — отчёт их
        // меняет, поэтому после батча кэш этого клиента сбрасывается.
        private readonly stagePredictDeals: StagePredictDealsCache,
        // Перехват клиента: смарты «Презентации»/«ЗПР» — только когда он есть.
        private readonly takeoverSmarts: TakeoverSmartsResolver,
    ) {}

    async execute(
        dto: EventSalesFlowDto,
        // Сокет клиента: уезжает в сайд-джобы, чтобы их `…:done` вернулся
        // точечно тому же клиенту (userId в роли адреса не годится — он
        // уникален только в рамках портала).
        socketId?: string,
    ): Promise<{
        success: boolean;
        commandsCount: number;
        entityType: string;
        entityId: number;
    }> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(dto.domain);

        const takeoverSettings = await this.settings.takeoverSettings(
            dto.domain,
        );
        const leadClosingOn = await this.settings.leadClosingEnabled(
            dto.domain,
        );
        const init = await this.initService.loadContext(
            dto,
            bitrix,
            portal,
            takeoverOptionsFor(
                takeoverSettings,
                dto.takeoverConfirmed,
                Boolean(dto.report?.isNoCall),
            ),
        );
        const ctx = new EventReportContext(dto, portal, init);
        // Классы поведения полей карточки — одним чтением настроек на отчёт:
        // модель полей собирается шесть раз (компания, лид, 4 роли сделок).
        ctx.setFieldPolicySettings(await this.settings.fieldPolicy(dto.domain));
        ctx.setStageRuleSettings(await this.settings.stageRule(dto.domain));
        ctx.setPostFailSettings(await this.settings.postFail(dto.domain));
        // «ОП Текущая история работы» старого формата: автор — кто отправил.
        ctx.setOpHistoryLegacyAuthor(
            (await this.settings.opHistoryLegacy(dto.domain))
                ? opHistoryLegacyAuthor(dto.departament?.currentUser)
                : null,
        );
        ctx.setBaseDealTitleAssign(
            await this.settings.baseDealTitleAssign(dto.domain),
        );
        ctx.setCompanyFollowsWork(
            await this.settings.companyFollowsWork(dto.domain),
        );
        // Признаки записей KPI/«ОП История»: каталог портала и тип клиента
        // из уже загруженных компании/сделки/лида.
        ctx.setKpiSigns(
            resolveEventReportKpiSigns(
                ctx,
                await this.settings.eventTags(dto.domain),
            ),
        );
        // «Взят в работу» и «На решение» по истории клиента в «ОП KPI»
        // (17.12.2026): одна читающая пачка на этом инстансе — до того, как
        // отчёт начнёт копить свои команды. Сбой — без этих признаков.
        await new EventReportKpiHistorySignsService(bitrix, portal).apply(ctx, {
            enabled: () => this.settings.kpiHistorySignsEnabled(dto.domain),
            pauseDays: () => this.settings.takenToWorkPauseDays(dto.domain),
        });
        // Режим руководителя: пометка ставится до flow-сервисов — её читают
        // история карточки, таймлайн, описание задачи и KPI.
        ctx.setActingManager(await this.actingManager.resolve(dto));

        const entityFlow = new EventReportEntityFlowService(bitrix, portal);
        const dealFlow = new EventReportDealFlowService(bitrix, portal);
        const taskFlow = new EventReportTaskFlowService(
            bitrix,
            portal,
            await this.settings.taskChecklistEnabled(dto.domain),
        );
        const kpiFlow = new EventReportKpiFlowService(bitrix, portal);
        const postFail = new EventReportPostFailService(bitrix, portal);
        const leadRelation = new EventReportLeadRelationService(bitrix, portal);
        const returnToTmc = new EventReportReturnToTmcService(bitrix, portal);
        const timeline = new EventReportTimelineService(bitrix);
        // Сделка запуска «ОП Основная» была закрыта: вернули в работу либо
        // работа ушла в другую — записи в ленту и уведомление (06.10.2026).
        const continuity = new BaseDealContinuityNotice(bitrix);
        // Клиент с открытой сделкой коллеги: второму — своя сделка, обоим —
        // записи в ленту, владельцу — уведомление (22.10.2026).
        const takeover = new BaseDealTakeoverNotice(bitrix);
        // Перехват клиента: работа бота или коллеги — отчитавшемуся (12.11.2026).
        const clientTakeover = new ClientTakeoverFlowService(
            bitrix,
            portal,
            ctx.takeover
                ? await this.takeoverSmarts.resolve(dto.domain)
                : { pres: null, zpr: null },
            takeoverSettings.notifyPrevious,
        );

        // KPI кладёт команды в буфер основной пачки (контракт KpiListFlowService).
        // По факту мы тут одна группа = весь endpoint; вся работа упадёт в один HTTP.
        const batch = new EventReportBatch(bitrix);

        // Чек-лист ЗАКРЫВАЕМОЙ задачи читается ДО всех flow-сервисов:
        // его итог уезжает в историю карточки, а её собирает entity-flow —
        // первый в цепочке. Один прямой вызов, batch не трогается.
        await taskFlow.readClosingChecklist(ctx);
        // Удалённые лиды не должны попасть в привязки новой задачи: с ними
        // Битрикс не показывает её в карточке сделки. Тоже прямой вызов.
        await taskFlow.readMissingLeads(ctx);
        // Чужая работа читается общим batch-аккумулятором — до команд отчёта.
        await clientTakeover.read(ctx);

        // dealFlow сам выключается для leadOnly (ctx.isDealFlow), возврат в
        // ТМЦ — тоже про движение сделок, поэтому гейтится стратегией явно.
        // Закрытие текущей задачи — до команд сделок: сделка, ушедшая в
        // финал, иначе закрывала задачу раньше нас (см. queueClose).
        taskFlow.queueClose(ctx);
        clientTakeover.queue(ctx);
        entityFlow.queue(ctx);
        const deals = dealFlow.queue(ctx);
        taskFlow.queue(ctx, deals);
        // await: дедуп финалов/уникальных читает существующие элементы
        // прямыми вызовами (batch-аккумулятор не трогается — см. flowDedup).
        const kpiRows = await kpiFlow.queue(ctx, deals, batch.buffer);
        /*
         * Список «ОП Презентации» НЕ пишем: его ведёт легаси-хук
         * (Laravel), и там он работает — решение владельца 27.08.
         * Две записи об одной презентации из двух систем были бы
         * хуже отсутствия одной. Новый контур ведёт СМАРТ
         * «Презентации» (presentation-flow), он и заменит список.
         */
        postFail.queue(ctx);
        // Закрытие лидов по итогу работы заменяет старый gsirk-статус лида:
        // две логики статуса на одном портале спорили бы друг с другом.
        if (!leadClosingOn) leadRelation.queue(ctx);
        /*
         * Запись в таймлайн — строго ПОСЛЕ deal-flow: она уходит и в саму
         * основную сделку, а её id при создании приезжает подстановкой
         * `$result[set_base_deal]` — команда сделки обязана стоять в очереди
         * раньше команды комментария.
         */
        timeline.queue(ctx, deals);
        await continuity.queueReopenNote(ctx);

        // Основная пачка — строго: Битрикс её не принял → исключение,
        // процессор ставит `failed` и снимает замок дубля. Хвост ниже без
        // ядра не выполняется. Полный ответ (флаши буфера + хвостовой вызов)
        // читает координатор сайд-очередей — id созданной план-задачи.
        const batchResults = await batch.send();
        // Сделка-владелец и существующая основная — своей пачкой, до чтения
        // стадии ниже (закрытие лидов): переполненная строка сделки больше не
        // откатывает задачу и KPI отчёта, а запись повторяется урезанной.
        await new BaseDealUpdateWriter(bitrix, dto.domain).writeAll([
            entityFlow.pendingDealUpdate,
            deals.baseDealUpdate,
        ]);
        // Уникальные KPI с кодом от сделки, созданной этой пачкой, — второй
        // волной, с её реальным номером (см. flushDeferredUnique).
        await kpiFlow.flushDeferredUnique(batchResults);

        // Стадии сделок клиента только что могли сдвинуться: следующий
        // предикт (следующее дело того же клиента) обязан увидеть новые,
        // а не дожидаться срока кэша.
        await this.stagePredictDeals.invalidate(dto.domain, {
            companyId:
                Number(ctx.company?.ID) || dto.context?.companyId || null,
            dealId: dto.context?.dealId ?? null,
        });

        // Финал (продажа/отказ) двигает статусы связанных заявок/лидов и
        // дописывает историю обработки — отдельными волнами ПОСЛЕ основного
        // батча (multiple-история требует свежих значений лида).
        // Формат crm-значений (`to_sale_deal`) зависит от фактических
        // привязок поля на портале — читаем их (кэш 10 мин на домен),
        // иначе связь продажи молча не сохранится.
        const leadRequestSync = new EventReportLeadRequestSyncService(
            bitrix,
            portal,
            await this.leadLinkDefinitions(ctx.domain, bitrix, portal),
        );
        await leadRequestSync.run(ctx);

        // Закрытие лидов рабочей сделки (lead_closing_enabled) — ПОСЛЕ
        // основного батча: стадия сделки уже сдвинута отчётом, по ней и
        // решаем. Ошибка отчёт не роняет (гасится внутри).
        if (leadClosingOn) {
            await new EventReportLeadClosingService(bitrix, portal).run(
                ctx,
                resolveReportBaseDealId(
                    deals.baseDealId,
                    findBatchResult(batchResults, SET_BASE_DEAL_CMD),
                ),
            );
        }

        // Возврат презентации в ТМЦ — ПОСЛЕ основного батча, как в легаси:
        // задача ТМЦ-менеджера ищется прямым запросом, компания отдаётся ему.
        if (ctx.strategy !== EEventReportFlowStrategy.LEAD_ONLY) {
            await returnToTmc.apply(ctx);
        }

        // Перенос: сообщение ответственному — ПОСЛЕ основного батча
        // (im.notify не батчится), ошибка отправки гасится внутри и отчёт
        // не роняет (todo2508-02 №4б).
        await taskFlow.notifyTransfer(ctx);

        // Режим руководителя: сотрудник узнаёт, что его дело отработали.
        await this.actingManager.notify(ctx, bitrix);

        // Закрытая сделка запуска осталась закрытой, а работа ушла в другую:
        // id новой известен только из ответа батча (ошибки гасятся внутри).
        await continuity.notifyContinuation(ctx, deals, batchResults);
        await continuity.notifyReopenHandover(ctx);
        await takeover.notify(ctx, deals, batchResults);
        await clientTakeover.notify(ctx, batchResults);

        // Считаем по СКЛЕЕННОМУ ответу — то есть по обоим источникам сразу.
        // Прежняя формула складывала число КОМАНД (reduce по `results`) с
        // числом ЧАНКОВ (`buffer.getResults().length`) — разные единицы, и на
        // штатном пути (`results` пуст, см. выше) наружу уезжала единица
        // вместо реального количества команд. DTO ответа при этом обещает
        // «сумму прямых команд и команд KPI-буфера» с примером 17 — то есть
        // контракт был верным, а реализация ему не соответствовала.
        const commandsCount = batchResults.reduce(
            (sum, chunk) => sum + Object.keys(chunk.result ?? {}).length,
            0,
        );

        // Сайд-flow (ЗПР и «Презентации») — отдельными очередями ПОСЛЕ
        // основного: отчёт уже «предварительно готов», элементы смартов
        // доезжают асинхронно и не удлиняют основной flow (решение владельца,
        // 2508). Сами pres-сделки уже отработали в основном батче — смарт их
        // НЕ заменяет и не отменяет. Постановкой (включая анкеты и id только
        // что созданной план-задачи, который читается из `batchResults` —
        // ответа того же батча, без единого лишнего запроса) занимается
        // координатор; его ошибки отчёт не роняют.
        // Внешний страховочный catch: внутри координатора каждый поток и
        // каждая постановка уже под своим catch'ем, но основной батч к этому
        // моменту ОТПРАВЛЕН — отчёт состоялся, и любая неучтённая ошибка
        // раскладки (например, отвалившийся клиент очереди) не имеет права
        // превратить успешный отчёт в ошибку для фронта. Ровно так же были
        // защищены оба прежних вызова dispatchZprFlow/dispatchPresentationFlow.
        await this.postFlow
            .dispatch({
                ctx,
                deals,
                batchResults,
                kpiRows,
                socketId,
            })
            .catch(error =>
                this.logger.warn(
                    `сайд-очереди не разложены: ${(error as Error).message}`,
                ),
            );

        this.logger.log(
            `event-report executed: entity=${ctx.entityType}:${ctx.entityId}, strategy=${ctx.strategy}, commands=${commandsCount}`,
        );
        return {
            success: true,
            commandsCount,
            entityType: ctx.entityType,
            entityId: ctx.entityId,
        };
    }

    /**
     * Определения полей-связей лида с портала: формат crm-значения зависит
     * от числа разрешённых типов (один → голый id, несколько → `D_123`).
     * Поле не установлено — не запрашиваем.
     */
    private async leadLinkDefinitions(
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
}
