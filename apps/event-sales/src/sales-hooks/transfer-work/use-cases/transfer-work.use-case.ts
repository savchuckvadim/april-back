import { Injectable, Logger } from '@nestjs/common';
import { BATCH_LINE_BREAK_SYMBOL } from '@lib/bitrix/consts/batch.consts';
import { getErrorDetails } from '@/shared';
import {
    mergeTaskCrmBindings,
    taskCrmBinding,
} from '@/modules/bitrix/domain/tasks/task/lib/task-crm-binding.util';
import { EnumSalesHookCode } from '../../core/constants/sales-hook-code.enum';
import {
    ISalesHookUseCase,
    SalesHookExecutionContext,
} from '../../core/contracts/sales-hook-use-case.contract';
import { PbxDealCategoryCodeEnum } from '@lib/portal-lib/portal/services/types/deals/portal.deal.type';
import { ITransferWorkItem } from '../dto/transfer-work.dto';
import { TransferWorkResultDto } from '../dto/transfer-work-result.dto';
import { SalesScopeService, ScopedDeal } from '../services/sales-scope.service';
import { startDealWaitingForAccept } from '../../../shared/lead-request/deal-work-timer.util';
import { UserNameResolver } from '../../../shared/lead-request/user-name.resolver';
import { CrmRelationsReassignService } from '../../../shared/crm-relations';
import {
    EMPTY_WORK_TAKEOVER_PLAN,
    WorkTakeoverService,
} from '../../../shared/work-takeover';
import { setManagerOp } from '../../../shared/lead-request/manager-op.util';
import { dealLeadIds } from '../../../cold-hook-v2/lib/deal-link-fields';
import { dealFailStageId } from '../../../shared/deal-stage';
import { closedSatelliteLabel } from '../lib/closed-satellite-label';
import { tmcDealFollowsWork } from '../lib/tmc-deal-follows-work';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { TransferPresentationsService } from '../services/transfer-presentations.service';

type BxRow = Record<string, unknown>;

/**
 * Сколько контактов клиента переназначать: команды идут в группу передачи
 * вместе со сделками и задачами, а группа обязана уместиться в один batch.
 */
const MAX_CONTACTS_REASSIGN = 10;

/** Остальные контакты — отдельными группами, по размеру одного batch. */
const CONTACTS_GROUP_SIZE = 50;

/** Заголовок задачи, которую ставим новому ответственному при передаче. */
const TRANSFER_TASK_TITLE = 'Звонок по переданной работе';

/**
 * ЗАДАЧА «ЗВОНОК ПО ПЕРЕДАННОЙ РАБОТЕ» ОТКЛЮЧЕНА.
 *
 * Решение владельца 17.09.2026: задача излишняя. Открытые задачи
 * передаваемой работы и так переезжают к новому ответственному (цикл выше),
 * а отдельная «Звонок по переданной работе» только дублировала их — и при
 * карусели SLA 16–17.09 плодилась по штуке на каждый круг.
 *
 * Выключено здесь, а не дефолтом `createCallTask`: флаг может прислать
 * фронт явно, и тогда смена дефолта ничего бы не остановила. Вернуть —
 * поменять на true.
 */
const TRANSFER_CALL_TASK_ENABLED = false;

/**
 * Категории-«аналитические спутники»: при передаче закрываются в fail.
 * Презентации среди них больше нет: запланированная презентация переходит
 * новому ответственному (TransferPresentationsService, 03.12.2026).
 */
const SATELLITE_CATEGORIES = new Set<PbxDealCategoryCodeEnum>([
    PbxDealCategoryCodeEnum.sales_xo,
]);

/**
 * Хук 2.2 «передать работу»: компания и/или сделки + задачи переезжают к
 * новому ответственному.
 *
 * Правила (решения ТЗ): sales_base — передаём (стадию не трогаем, опция
 * moveMainDealToCold); открытые презентации (сделки и элементы смарта) —
 * передаём; ХО — ЗАКРЫВАЕМ в fail-стадию своей
 * категории; tmc — остаётся у сотрудника ТМЦ, если работу передают не от
 * него (tmc-deal-follows-work); service — только смена ответственного; чужие
 * воронки не трогаем; KPI/списки не трогаем; задачи получают GROUP_ID группы ОП и
 * нового ответственного, название не меняется (в нём тип события — см.
 * цикл задач); дедлайны как есть.
 * Повторяемость бесконечная: каждый шаг — установка в целевое значение.
 * Graceful: нерезолвящаяся fail-стадия → warning, сделка не закрывается.
 */
@Injectable()
export class TransferWorkUseCase
    implements ISalesHookUseCase<ITransferWorkItem, TransferWorkResultDto>
{
    readonly hook = EnumSalesHookCode.TRANSFER_WORK;
    private readonly logger = new Logger(TransferWorkUseCase.name);

    constructor(
        /** Имена в истории сделки: «ХО передан: Вадим Савчук → Иван Петров». */
        private readonly userNames: UserNameResolver,
        /** Смарт «Презентации» портала — его элементы переходят с работой. */
        private readonly presSmart: PbxPresentationSmartService,
    ) {}

    async execute(
        ctx: SalesHookExecutionContext,
        items: ITransferWorkItem[],
    ): Promise<TransferWorkResultDto> {
        const entityKeys: string[] = [];
        const warnings: string[] = [];

        for (const item of items) {
            try {
                warnings.push(...(await this.transferOne(ctx, item)));
                entityKeys.push(
                    item.companyId
                        ? `company:${item.companyId}`
                        : `deals:${(item.dealIds ?? []).join('+')}`,
                );
            } catch (error) {
                const { message } = getErrorDetails(error);
                warnings.push(`Ошибка передачи: ${message}`);
            }
        }
        await ctx.buffer.flush();

        return {
            implemented: true,
            entityKeys,
            message: `Передача выполнена (${entityKeys.length}); предупреждений: ${warnings.length}.`,
            warnings,
        };
    }

    private async transferOne(
        ctx: SalesHookExecutionContext,
        item: ITransferWorkItem,
    ): Promise<string[]> {
        /*
         * Прошлые элементы пачки уже лежат в карте batch-команд (endGroup
         * кладёт их туда, а отправляет flush). Чтение ниже тоже идёт batch'ем
         * и увезло бы их с собой, мимо результатов буфера, — отправляем их
         * сначала своим путём.
         */
        await ctx.buffer.flush();
        const scopeService = new SalesScopeService(ctx.bitrix, ctx.portal);
        const scope = await scopeService.collect({
            companyId: item.companyId,
            dealIds: item.dealIds,
        });
        /*
         * Контакты клиента — тому же новому ответственному (решение
         * владельца 17.09.2026: «ответственный новый везде», поверхностно:
         * контакты основных сделок и компании). Читаем ДО первой записи.
         */
        const baseDeals = scope.deals.filter(
            scoped =>
                scoped.categoryCode === PbxDealCategoryCodeEnum.sales_base,
        );
        const baseDealIds = baseDeals.map(scoped => Number(scoped.deal.ID));
        const relations = new CrmRelationsReassignService(ctx.bitrix);
        const contactIds = await relations.collectContactIds({
            dealIds: baseDealIds,
            leadIds: [],
            companyIds: item.companyId ? [item.companyId] : [],
        });
        /*
         * Лиды основных сделок и открытые дела CRM — тоже новому
         * ответственному: ответственный — одно синхронное поле, а дела
         * (напоминания роботов) иначе висят на прежнем (сделка 84879,
         * 22.09.2026). Задачи переезжают циклом ниже. Читаем ДО записи.
         */
        const leadIds = [
            ...new Set(
                baseDeals.flatMap(scoped =>
                    dealLeadIds(ctx.portal, scoped.deal),
                ),
            ),
        ];
        const openLeadIds = await this.openLeadIds(ctx, leadIds);
        const takeover = new WorkTakeoverService(ctx.bitrix);
        const [takeoverPlan = EMPTY_WORK_TAKEOVER_PLAN] =
            await takeover.collect(
                [{ leadIds: openLeadIds, dealIds: baseDealIds }],
                'batch',
            );
        // Запланированные презентации — тоже читаем ДО первой записи.
        const presentations = new TransferPresentationsService(
            ctx.bitrix,
            ctx.portal,
            await this.presSmart.resolveInfo(ctx.domain),
        );
        const presPlan = await presentations.collect({
            baseDealIds,
            companyId: item.companyId ?? null,
            scopeDealIds: scope.deals
                .filter(
                    scoped =>
                        scoped.categoryCode ===
                        PbxDealCategoryCodeEnum.sales_presentation,
                )
                .map(scoped => Number(scoped.deal.ID)),
        });
        /*
         * Имена для истории сделок — после чтений и ДО первой записи:
         * resolve шлёт свой batch, а карта команд сейчас пуста (буфер сброшен
         * в начале, чтения выше отправили свои команды сами).
         */
        const names = await this.userNames.resolve(ctx.domain, ctx.bitrix, [
            item.newResponsibleId,
            ...scope.deals.map(scoped => Number(scoped.deal.ASSIGNED_BY_ID)),
        ]);
        // Таймер подтверждения + «ХО передан: A → B» в историю сделки.
        // Закрываемым сателлитам не ставится: закрытую сделку не подтверждают.
        const startWaiting = (scoped: ScopedDeal, fields: BxRow): void =>
            startDealWaitingForAccept(
                ctx.portal,
                fields,
                scoped.deal as unknown as BxRow,
                item.newResponsibleId,
                names,
            );
        const warnings = [
            ...scope.warnings,
            ...scope.foreign,
            ...takeoverPlan.warnings,
            ...presPlan.warnings,
        ];
        const newResponsible = String(item.newResponsibleId);
        const groupId = ctx.portal.getSalesTaskGroupId();

        const closedSatellites: string[] = [];
        let mainDealId: number | null = null;

        for (const scoped of scope.deals) {
            const dealId = Number(scoped.deal.ID);
            if (scoped.categoryCode === PbxDealCategoryCodeEnum.sales_base) {
                mainDealId = mainDealId ?? dealId;
                const fields: BxRow = { ASSIGNED_BY_ID: newResponsible };
                // «Менеджер по продажам Гарант» идёт за ответственным (25.10).
                setManagerOp(ctx.portal, 'deal', fields, item.newResponsibleId);
                if (item.moveMainDealToCold) {
                    const stageId = this.stageId(ctx, scoped, 'sales_cold');
                    if (stageId) fields.STAGE_ID = stageId;
                    else
                        warnings.push(
                            `Стадия sales_cold не сопоставлена — основная сделка ${dealId} осталась в своей стадии`,
                        );
                }
                startWaiting(scoped, fields);
                ctx.buffer.queue(() =>
                    ctx.bitrix.batch.deal.update(
                        `tw_base_${dealId}`,
                        dealId,
                        fields as never,
                    ),
                );
                continue;
            }

            // Презентации передаются своей группой ниже (presPlan).
            if (
                scoped.categoryCode ===
                PbxDealCategoryCodeEnum.sales_presentation
            ) {
                continue;
            }

            if (
                scoped.categoryCode &&
                SATELLITE_CATEGORIES.has(scoped.categoryCode)
            ) {
                // «Проще закрыть аналитические сделки» — решение клиента.
                const failStage = this.failStageId(ctx, scoped);
                if (!failStage) {
                    warnings.push(
                        `Fail-стадия воронки ${scoped.categoryCode} не сопоставлена — сделка ${dealId} не закрыта`,
                    );
                    continue;
                }
                ctx.buffer.queue(() =>
                    ctx.bitrix.batch.deal.update(`tw_sat_${dealId}`, dealId, {
                        STAGE_ID: failStage,
                    } as never),
                );
                closedSatellites.push(
                    closedSatelliteLabel(
                        ctx.portal.getDealCategoryByCode(scoped.categoryCode),
                        dealId,
                        this.textOf((scoped.deal as unknown as BxRow).TITLE),
                    ),
                );
                continue;
            }

            // Клиента ОП передали другому менеджеру ОП — заявка осталась
            // работой сотрудника ТМЦ, который её подал.
            if (
                scoped.categoryCode === PbxDealCategoryCodeEnum.tmc_base &&
                !tmcDealFollowsWork(
                    scoped.deal,
                    baseDeals.map(({ deal }) => deal),
                )
            ) {
                continue;
            }

            // tmc/service и прочие наши: новый ответственный и менеджер.
            const otherFields: BxRow = { ASSIGNED_BY_ID: newResponsible };
            setManagerOp(
                ctx.portal,
                'deal',
                otherFields,
                item.newResponsibleId,
            );
            startWaiting(scoped, otherFields);
            ctx.buffer.queue(() =>
                ctx.bitrix.batch.deal.update(
                    `tw_other_${dealId}`,
                    dealId,
                    otherFields as never,
                ),
            );
        }

        // Компания — новому ответственному и менеджеру.
        if (item.companyId) {
            const companyId = item.companyId;
            const companyFields: BxRow = { ASSIGNED_BY_ID: newResponsible };
            setManagerOp(
                ctx.portal,
                'company',
                companyFields,
                item.newResponsibleId,
            );
            ctx.buffer.queue(() =>
                ctx.bitrix.batch.company.update(
                    `tw_company_${companyId}`,
                    companyId,
                    companyFields as never,
                ),
            );
        }

        // Первые контакты — в основной группе, остальные — своими группами
        // после неё (см. queueRestContacts): переезжают все.
        relations.queueContactsResponsible(
            ctx.buffer,
            contactIds.slice(0, MAX_CONTACTS_REASSIGN),
            item.newResponsibleId,
            'tw_ct',
        );

        // Задачи: целевые значения, идемпотентный префикс, заметка о закрытом.
        // Перенос строки через BATCH_LINE_BREAK_SYMBOL: задача обновляется
        // batch-командой, обычный `\n` там съедается и текст склеивается.
        const closedNote = closedSatellites.length
            ? `${BATCH_LINE_BREAK_SYMBOL}[Передача работы] Закрыты аналитические сделки: ${closedSatellites.join('; ')}`
            : '';
        let movedTasks = 0;
        for (const task of scope.openTasks) {
            const row = task as unknown as BxRow;
            const taskId = Number(row.id ?? row.ID);
            if (!Number.isFinite(taskId)) continue;
            const deadline = this.textOf(row.deadline ?? row.DEADLINE);
            if (
                !item.includeOverdue &&
                deadline &&
                Date.parse(deadline) < Date.now()
            ) {
                warnings.push(
                    `Задача ${taskId} просрочена и пропущена (includeOverdue=false)`,
                );
                continue;
            }
            const bindings = this.refListOf(row.ufCrmTask ?? row.UF_CRM_TASK);
            /*
             * Название задачи НЕ меняем: по нему «Звонки» определяют тип
             * события. Префикс «Звонок» нужен был на время переезда, а потом
             * превращал «⚡ Презентация» в звонок — отчёт по ней уходил
             * звонком, запланированная презентация висела
             * (garantservisvoronezh, 27587 и 27003, 03.12.2026). Задача без
             * типа в названии и так считается обычным звонком.
             */
            const payload: BxRow = {
                RESPONSIBLE_ID: item.newResponsibleId,
                UF_CRM_TASK: mergeTaskCrmBindings(
                    bindings,
                    mainDealId ? [taskCrmBinding('DEAL', mainDealId)] : [],
                ),
                ...(groupId ? { GROUP_ID: groupId } : {}),
            };
            if (closedNote) {
                payload.DESCRIPTION = `${this.textOf(row.description ?? row.DESCRIPTION)}${closedNote}`;
            }
            ctx.buffer.queue(() =>
                ctx.bitrix.batch.task.update(
                    `tw_task_${taskId}`,
                    taskId,
                    payload as never,
                ),
            );
            movedTasks += 1;
        }

        /*
         * Новому ответственному — задача «Звонок», если попросили.
         *
         * НО НЕ ВТОРУЮ ТАКУЮ ЖЕ. 16.09.2026 SLA передавал одну сделку по
         * кругу каждые десять минут, и каждая передача добавляла ещё одну
         * задачу «Звонок по переданной работе» — к вечеру их набралось под
         * три десятка на карточку. Лимит передач такое теперь ограничивает,
         * но плодить задачу нельзя и в пределах лимита: открытая задача с
         * тем же заголовком означает, что следующий шаг уже поставлен.
         */
        const alreadyAsked = scope.openTasks.some(
            task =>
                this.textOf(
                    (task as unknown as BxRow).title ??
                        (task as unknown as BxRow).TITLE,
                ) === TRANSFER_TASK_TITLE,
        );
        if (TRANSFER_CALL_TASK_ENABLED && alreadyAsked) {
            warnings.push(
                'Задача «по переданной работе» уже открыта — вторая не создаётся',
            );
        }
        if (
            TRANSFER_CALL_TASK_ENABLED &&
            item.createCallTask &&
            !alreadyAsked &&
            (mainDealId || item.companyId)
        ) {
            const bindings: string[] = [];
            if (item.companyId)
                bindings.push(taskCrmBinding('COMPANY', item.companyId));
            if (mainDealId) bindings.push(taskCrmBinding('DEAL', mainDealId));
            ctx.buffer.queue(() =>
                ctx.bitrix.batch.task.add(
                    `tw_task_add_${item.companyId ?? mainDealId}`,
                    {
                        TITLE: TRANSFER_TASK_TITLE,
                        RESPONSIBLE_ID: item.newResponsibleId,
                        // Постановщик = ответственный: иначе Битрикс ставит
                        // владельца интеграции (админа портала).
                        CREATED_BY: item.newResponsibleId,
                        UF_CRM_TASK: bindings,
                        ...(groupId ? { GROUP_ID: groupId } : {}),
                    } as never,
                ),
            );
        }

        await ctx.buffer.endGroup();

        // Запланированные презентации (сделки и элементы смарта) — своей
        // группой: основная и так подходит к лимиту 50.
        if (presPlan.dealIds.length || presPlan.elementIds.length) {
            presentations.queue(ctx.buffer, presPlan, item.newResponsibleId);
            await ctx.buffer.endGroup();
        }

        /*
         * Лиды и дела — своей группой: команды независимы, а основная группа
         * (сделки, компания, контакты, задачи) и так подходит к лимиту 50.
         */
        for (const leadId of openLeadIds) {
            const fields: BxRow = { ASSIGNED_BY_ID: newResponsible };
            setManagerOp(ctx.portal, 'lead', fields, item.newResponsibleId);
            ctx.buffer.queue(() =>
                ctx.bitrix.batch.lead.update(
                    `tw_lead_${leadId}`,
                    leadId,
                    fields as never,
                ),
            );
        }
        const taken = takeover.queue(
            ctx.buffer,
            { ...takeoverPlan, tasks: [] },
            item.newResponsibleId,
            'tw_act',
        );
        await ctx.buffer.endGroup();

        // Остальные контакты клиента — «ответственный новый везде» (17.09),
        // все до одного (25.10), группами по размеру batch.
        const restContacts = contactIds.slice(MAX_CONTACTS_REASSIGN);
        for (let i = 0; i < restContacts.length; i += CONTACTS_GROUP_SIZE) {
            relations.queueContactsResponsible(
                ctx.buffer,
                restContacts.slice(i, i + CONTACTS_GROUP_SIZE),
                item.newResponsibleId,
                `tw_ct${i}`,
            );
            await ctx.buffer.endGroup();
        }

        this.logger.log(
            `transfer-work: сделок ${scope.deals.length}, задач ${movedTasks}, ` +
                `лидов ${openLeadIds.length}, дел ${taken.activitiesMoved}, ` +
                `контактов ${contactIds.length}, ` +
                `презентаций передано ${presPlan.dealIds.length} ` +
                `(элементов смарта ${presPlan.elementIds.length}), ` +
                `сателлитов закрыто ${closedSatellites.length}`,
        );
        return warnings;
    }

    /**
     * Открытые лиды сделок — только их переводим: закрытый лид (продажа,
     * отказ) — история, ответственного там не трогаем. Один прямой вызов;
     * сбой — лиды пропускаем, передача идёт дальше.
     */
    private async openLeadIds(
        ctx: SalesHookExecutionContext,
        leadIds: number[],
    ): Promise<number[]> {
        if (!leadIds.length) return [];
        try {
            const response = (await ctx.bitrix.api.call('crm.lead.list', {
                filter: { ID: leadIds, STATUS_SEMANTIC_ID: 'P' },
                select: ['ID'],
                // Общее число не нужно — без него Битрикс отвечает быстрее.
                start: -1,
            })) as { result?: BxRow[] } | undefined;
            return (response?.result ?? [])
                .map(row => Number(row.ID))
                .filter(id => Number.isInteger(id) && id > 0);
        } catch (error) {
            this.logger.warn(
                `transfer-work: лиды не прочитаны, ответственный на них не сменён: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return [];
        }
    }

    private stageId(
        ctx: SalesHookExecutionContext,
        scoped: ScopedDeal,
        stageCode: string,
    ): string | null {
        if (!scoped.categoryCode) return null;
        const category = ctx.portal.getDealCategoryByCode(scoped.categoryCode);
        const stage = category?.stages.find(st => st.code === stageCode);
        return category && stage
            ? `C${category.bitrixId}:${stage.bitrixId}`
            : null;
    }

    /** Fail-стадия своей категории: `{prefix}_fail` (graceful: null). */
    private failStageId(
        ctx: SalesHookExecutionContext,
        scoped: ScopedDeal,
    ): string | null {
        return scoped.categoryCode
            ? dealFailStageId(ctx.portal, scoped.categoryCode)
            : null;
    }

    private refListOf(raw: unknown): string[] {
        if (raw == null || raw === false) return [];
        const items = Array.isArray(raw) ? raw : [raw];
        return items
            .map(value =>
                typeof value === 'string' || typeof value === 'number'
                    ? String(value).trim()
                    : '',
            )
            .filter(Boolean);
    }

    private textOf(raw: unknown): string {
        if (typeof raw === 'string') return raw.trim();
        if (typeof raw === 'number' || typeof raw === 'bigint') {
            return String(raw);
        }
        return '';
    }
}
