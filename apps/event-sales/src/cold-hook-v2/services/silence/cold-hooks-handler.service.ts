import { PBXService } from '@/modules/pbx/pbx.service';
import { BitrixService } from '@/modules/bitrix';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PbxZprSmartService } from '@lib/portal-lib/pbx/pbx-zpr-smart';
import { HttpException, HttpStatus, Injectable, Logger } from '@nestjs/common';
import { IColdHookSilenceHandlerData } from '../../type/cold-hook-silence.interface';
import { ColdCallV2UseCase } from '../../use-cases/cold-call.use-case';
import { getErrorDetails } from '@/shared';

import {
    ColdStartDecision,
    decideColdStart,
} from '../../lib/cold-force.decision';
import { ColdRelationsCollectorV2Service } from '../relations/cold-relations-collector.service';
import {
    ColdCloseResult,
    ColdRelationsCloserV2Service,
} from '../relations/cold-relations-closer.service';
import { ColdSmartInfos } from '../relations/cold-relations.types';
import { ColdTargetResolverV2Service } from '../target/cold-target-resolver.service';
import { ColdTarget, ResolvedColdTarget } from '../target/cold-target.types';
import {
    buildColdCallMissingNote,
    resolveColdCallData,
} from '../../lib/cold-call-intent';
import { BitrixEntityType } from '@lib/bitrix/domain/enums/bitrix-constants.enum';
import { XoDispatchMarkerModel } from '../../../shared/xo-dispatch/xo-dispatch-marker.model';
import {
    toXoBusyMode,
    XO_INTENT_FIELD_CODES,
} from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';
import { bxFieldText } from '@lib/shared/lib/utils';
import { EnumColdCallEntityType } from '../../dto/cold.dto';
import { ActiveStaffService } from '../../../shared/active-staff/active-staff.service';
import { XoIntentModel } from '../../../lead-request/intake/xo-intent.model';
import dayjs from 'dayjs';
import {
    buildColdStartPushes,
    buildColdStartTimeline,
    ColdStartTimelineInput,
} from '../timeline/cold-start-timeline.formatter';
import { ColdStartNotifyV2Service } from '../timeline/cold-start-notify.service';
import { ColdStartTimelineV2Service } from '../timeline/cold-start-timeline.service';
import { UserNameResolver } from '../../../shared/lead-request/user-name.resolver';
import { SalesBatchGroupBuffer as ColdHookBatchGroupBuffer } from '../../../shared/batch';
import { LeadRequestAcceptService } from '../../../lead-request/services/lead-request-accept.service';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
    toXoStartBusyDuplicateTask,
    XO_START_BASE_DEAL_TITLE_MODE,
} from '@lib/portal-lib/store/app-settings';
import { buildColdNewDealClient } from '../../lib/cold-new-deal-client';
import {
    ColdAddressedXoPlan,
    ColdAddressedXoV2Service,
    EMPTY_ADDRESSED_XO_PLAN,
} from '../addressed-xo/cold-addressed-xo.service';
import { XoLaunchRegistryService } from '../../../shared/xo-dispatch/launch/xo-launch-registry.service';
import { XO_LAUNCH_REPEAT_NOTE } from '../../../shared/xo-dispatch/launch/xo-launch.rule';
import { ColdLaunchGate } from './cold-launch-gate';
import {
    COLD_FLOW_DEFAULT_OPTIONS,
    ColdFlowOptions,
} from '../../lib/cold-flow-options';
import {
    COLD_BUSY_CLIENT_DEFAULT_OPTIONS,
    ColdBusyClientOptions,
    ColdBusyClientStep,
} from './cold-busy-client.step';

/** Что решено по хуку в фазе чтения — вход фазы записи. */
interface PreparedTarget {
    target: ResolvedColdTarget;
    decision: ColdStartDecision;
    closed: ColdCloseResult;
    noteInput: ColdStartTimelineInput;
    /** Лиды и контакты клиента, которые адресный ХО переназначит. */
    addressed: ColdAddressedXoPlan;
}

/**
 * Обрабатывает множество хуков одного окна тишины.
 *
 * v2 (шаги 2–7 плана): на каждый хук — цель ({@link ColdTargetResolverV2Service})
 * → связи клиента ({@link ColdRelationsCollectorV2Service}) → решение по
 * `force` ({@link decideColdStart}) → закрытие ({@link ColdRelationsCloserV2Service})
 * → записи таймлайна и создание холодной работы (use-case, только `proceed`)
 * → push тем, у кого забрали / попытались забрать. v1 матчил хук по
 * `company.ID === entityId` и закрывал только сделки и задачи компании;
 * здесь закрываются ещё элементы смартов и даты планов, а чужая работа при
 * `force=N` уступается.
 *
 * ДВЕ ФАЗЫ, как в v1 (ревью 02.09): сначала ВСЁ чтение и закрытие по всем
 * хукам, потом ВСЯ запись группами в общий буфер и один flush. Иначе группа
 * создания хука N, уже закоммиченная `endGroup`, уезжала бы ЧУЖИМ батчем —
 * следующим же чтением хука N+1: `bitrix.api` держит одну карту команд на
 * все `batch.*`-сервисы, и любой `callBatchWithConcurrency` отправляет и
 * очищает её целиком, ломая учёт буфера и атомарность `$result[...]`.
 *
 * Корень-сделка без компании (шаг 6) идёт той же цепочкой: связи от
 * входной сделки, новые сделки без COMPANY_ID с контактом/лидом входной.
 */
@Injectable()
export class ColdHooksHandlerV2Service {
    private readonly logger = new Logger(ColdHooksHandlerV2Service.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly presSmart: PbxPresentationSmartService,
        private readonly zprSmart: PbxZprSmartService,
        private readonly userNames: UserNameResolver,
        private readonly appSettings: PortalAppSettingsService,
        private readonly launches: XoLaunchRegistryService,
        private readonly activeStaff: ActiveStaffService,
    ) {
        this.logger.log('Cold Hooks Silence Handler initialized');
    }

    async handleHooks(
        domain: string,
        hooks: IColdHookSilenceHandlerData['collected'],
    ): Promise<void> {
        const startedAt = Date.now();
        const hooksCount = hooks ? Object.keys(hooks).length : 0;
        // «Выигрывает первый»: повторный запуск по клиенту, пока выполнялся
        // предыдущий, не выполняется (xo-launch.rule, gsr 20.11.2026).
        const gate = new ColdLaunchGate(this.launches, domain);
        try {
            this.logger.log('Cold hooks handling started', {
                domain,
                hooksCount,
            });
            if (!hooks || hooksCount === 0) {
                this.logger.log('No Cold Hooks to create', { domain });
                return;
            }
            const { bitrix, portal, PortalModel } = await this.pbx.init(domain);
            if (!portal) {
                throw new HttpException(
                    'Cold hook portal notfound for domain: ' + domain,
                    HttpStatus.BAD_REQUEST,
                );
            }
            const targetResolver = new ColdTargetResolverV2Service(
                PortalModel,
                bitrix,
            );
            const collector = new ColdRelationsCollectorV2Service(
                PortalModel,
                bitrix,
            );
            const closer = new ColdRelationsCloserV2Service(
                PortalModel,
                bitrix,
            );
            const timeline = new ColdStartTimelineV2Service(bitrix);
            const notify = new ColdStartNotifyV2Service(bitrix);
            const companyFollows = await this.companyFollowsResponsible(domain);
            // Клиент уже в работе (`busy=skip` / `assign`) — один шаг на окно.
            const busyStep = new ColdBusyClientStep(
                domain,
                bitrix,
                this.userNames,
                this.activeStaff,
                await this.busyClientOptions(domain),
            );
            const useCase = new ColdCallV2UseCase(
                PortalModel,
                bitrix,
                !(await this.opHistoryLegacy(domain)),
                companyFollows,
            );
            // Адресный ХО: лиды и контакты — новому ответственному. План
            // принятия — чистый расчёт, его зависимости (PBXService,
            // UserNameResolver) у обработчика уже есть: модуль заявок не нужен.
            const addressedXo = new ColdAddressedXoV2Service(
                PortalModel,
                bitrix,
                new LeadRequestAcceptService(this.pbx, this.userNames),
                companyFollows,
            );
            // Резолв смартов — один на окно тишины, null = не установлен.
            const smarts: ColdSmartInfos = {
                pres: await this.presSmart.resolveInfo(domain),
                zpr: await this.zprSmart.resolveInfo(domain),
            };

            const baseDealTitleMode = await this.baseDealTitleMode(domain);

            // ===== Фаза 1: чтение, решение, закрытие — по всем хукам =====
            const resolved = await targetResolver.resolve(hooks);
            const {
                proceed: targets,
                repeated,
                redelivered,
            } = await gate.split(resolved);
            this.warnBusyFieldMissing(domain, PortalModel, targets);
            const prepared: PreparedTarget[] = [];
            /**
             * Цели, которые не выполняются, но хук ОТРАБОТАЛ: не хватило
             * данных, повторный запуск либо обход занятого клиента
             * (`skipBusy`). Объясняем в таймлайне карточки запуска и ставим
             * метку «хук отправлен» — иначе крон дослал бы.
             */
            const incomplete: { target: ColdTarget; note: string }[] =
                repeated.map(target => ({
                    target,
                    note: XO_LAUNCH_REPEAT_NOTE,
                }));
            /**
             * Хуки, по которым обзвон не поставлен из-за занятости клиента
             * (обход либо задача уже есть). Хук отработал и сказал результат:
             * запуск завершён (markDone), иначе повтор, принятый в этом окне,
             * пошёл бы следующим окном уже по стёртому полю режима.
             */
            const skippedBusy: ColdTarget[] = [];
            /** Предупреждения окна, уже отправленные в Telegram. */
            const warned = new Set<string>();
            /** Создали работу или уступили чужой — запуск завершён. */
            const completed: ColdTarget[] = [];
            /**
             * Сделки, на которых окно споткнулось. Раньше любая ошибка на
             * одной сделке роняла ВСЁ окно: 09.11.2026 на garant один 500
             * портала оставил 85 сделок без работы (у 8 старая уже была
             * закрыта). Теперь сделка пропускается, метка «хук отправлен» на
             * ней не ставится — её дошлёт подстраховка xo-dispatch-rescue.
             */
            const failed: { hookKey: string; message: string }[] = [];
            for (const target of targets) {
                try {
                    await this.prepareTarget(target, {
                        domain,
                        PortalModel,
                        bitrix,
                        smarts,
                        collector,
                        closer,
                        addressedXo,
                        prepared,
                        incomplete,
                        skippedBusy,
                        busyStep,
                        warned,
                    });
                } catch (error) {
                    const { message } = getErrorDetails(error);
                    failed.push({ hookKey: target.hookKey, message });
                    this.logger.warn(
                        `[v2] hook=${target.hookKey} ${this.describe(target)}: сбой чтения/закрытия — сделка пропущена, подберёт подстраховка (${message})`,
                        { telegram: true, domain, hookKey: target.hookKey },
                    );
                }
            }

            /**
             * Отметка «хук отработал» (`op_xo_revive_sent_at`) на ТОЙ
             * сущности, которую пометил робот — то есть на входе хука, а не
             * на вычисленном владельце.
             *
             * Это вторая фаза подстраховки. Робот ставит
             * `op_xo_revive_queued_at` ПЕРЕД вызовом, бэкенд — `sent_at`
             * после обработки; крон досылает те элементы, где queued новее
             * sent. Без этой записи КАЖДЫЙ нормально отработавший хук
             * выглядел бы для крона недоехавшим, и клиент получал бы второй
             * холодный звонок через порог досылки.
             *
             * Ставится и на `yield` (хук решил уступить чужую работу), и на
             * цели без данных: хук ОТРАБОТАЛ и сказал результат. Повтор с
             * теми же данными дал бы тот же исход и только спамил бы
             * таймлайн — перевзводит подстраховку робот, записывая свежий
             * `queued_at`.
             */
            const queueSentMark = (target: ColdTarget): void => {
                const entityType =
                    target.hook.entityType === EnumColdCallEntityType.COMPANY
                        ? 'company'
                        : 'deal';
                const markers = new XoDispatchMarkerModel(
                    PortalModel,
                    entityType,
                );
                const fieldName = markers.fieldName('sentAt');
                const entityId = Number(target.hook.entityId);
                if (!Number.isFinite(entityId) || entityId <= 0) return;
                const cmd = `xo2_sent_${target.hookKey}`;
                const fields: Record<string, string> = {};
                // Метки подстраховки на портале может не быть — разовые
                // признаки запуска ниже сбрасываются всё равно.
                if (fieldName) {
                    fields[fieldName] = dayjs()
                        .tz(PortalModel.getTimezone())
                        .format('DD.MM.YYYY HH:mm:ss');
                }
                /*
                 * «ОП ХО с очищением?» — разовый выбор отправившего: после
                 * отработки сбрасываем, иначе следующий ХО по карточке
                 * (подстраховка берёт признак оттуда) снова забрал бы клиента
                 * у коллеги (решение владельца 19.10.2026).
                 */
                const forceField = PortalModel.getEntityFieldByCode(
                    entityType,
                    XO_INTENT_FIELD_CODES.isForce,
                );
                if (forceField) {
                    fields[PortalModel.getFieldBitrixId(forceField)] = '0';
                }
                /*
                 * «ОП ХО: клиент в работе»: `take` в карточке — разовый выбор,
                 * как «ОП ХО с очищением?», и сбрасывается на ЛЮБОМ исходе
                 * (старт, уступка, обход, нехватка данных, повтор): иначе через
                 * месяцы реанимация отказников прочитала бы его и забрала
                 * клиента у коллеги. `skip` / `assign` остаются — их читают
                 * подстраховка и реанимация, а стирать их при flush опасно
                 * (гонка с повторным запуском). Ключ — по слепку, без него —
                 * канонное имя из строки карточки (поле поставили руками).
                 */
                const row = (
                    entityType === 'company' ? target.company : target.entryDeal
                ) as Record<string, unknown> | null;
                const busyKey = row
                    ? new XoIntentModel(
                          PortalModel,
                          entityType,
                      ).busyModeFieldKey(row)
                    : null;
                if (
                    busyKey &&
                    toXoBusyMode(bxFieldText(row?.[busyKey])) === 'take'
                ) {
                    fields[busyKey] = '';
                }
                if (!Object.keys(fields).length) return;
                buffer.queue(() =>
                    entityType === 'company'
                        ? bitrix.batch.company.update(
                              cmd,
                              entityId,
                              fields as never,
                          )
                        : bitrix.batch.deal.update(
                              cmd,
                              entityId,
                              fields as never,
                          ),
                );
            };

            // ===== Фаза 2: запись — группа на хук, один flush =====
            /**
             * Каждый хук = одна атомарная группа batch-команд. Буфер
             * гарантирует, что группа уходит в один HTTP-batch (≤50) —
             * $result[cmdKey] работает между сделкой → задачей → элементом
             * списка. Записи таймлайна — первыми в группу; в yield группа
             * состоит только из них.
             */
            // strict: упавший чанк записи — исключение, а не «finished» с
            // молча потерянными сделками (окно 10:43 09.11.2026).
            const buffer = new ColdHookBatchGroupBuffer(bitrix, {
                strict: true,
            });
            let created = 0;
            let yielded = 0;
            /** Обзвонов, поставленных работающему (`busy=assign`). */
            let assigned = 0;
            // Объяснения по целям, которым не хватило данных — своей
            // группой: записи независимы и ссылок друг на друга не имеют.
            for (const item of incomplete) {
                /*
                 * Запись уходит НА ВХОД ХУКА, а не на вычисленный корень.
                 * Человек смотрит ту карточку, из которой запускал: у
                 * входа-сделки с компанией корнем становится компания, и
                 * объяснение «не хватает данных» уезжало бы в чужую
                 * карточку — со стороны это выглядит как «вообще ничего не
                 * произошло».
                 */
                const fromCompany =
                    item.target.hook.entityType ===
                    EnumColdCallEntityType.COMPANY;
                const entityType = fromCompany
                    ? BitrixEntityType.COMPANY
                    : BitrixEntityType.DEAL;
                const entityId = Number(item.target.hook.entityId);
                if (entityId) {
                    timeline.queue(
                        item.target.hookKey,
                        [{ entityType, entityId, comment: item.note }],
                        buffer,
                    );
                }
                queueSentMark(item.target);
                await buffer.endGroup();
            }
            for (const item of prepared) {
                timeline.queue(
                    item.target.hookKey,
                    buildColdStartTimeline(item.noteInput),
                    buffer,
                );
                if (item.decision.mode === 'yield') {
                    yielded += 1;
                    this.logger.log('Cold hook yielded to foreign work', {
                        telegram: true,
                        domain,
                        hookKey: item.target.hookKey,
                        foreign: item.decision.foreign,
                        closed: item.closed.closedDealIds,
                    });
                    // Уступили чужой работе — но хук ОТРАБОТАЛ: повтор дал
                    // бы то же решение и только спамил бы таймлайн.
                    queueSentMark(item.target);
                    await buffer.endGroup();
                    completed.push(item.target);
                    continue;
                }
                try {
                    await useCase.flow(
                        item.target,
                        item.closed.preservedBaseDeal,
                        null,
                        buffer,
                        // Контакты клиента уже прочитаны адресным ХО.
                        buildColdNewDealClient(
                            item.target,
                            item.addressed.contactIds,
                            baseDealTitleMode,
                        ),
                        this.flowOptions(item.decision, busyStep.options),
                    );
                    /*
                     * Строго ПОСЛЕ работы: flow() закрывает свою группу, и
                     * лиды, контакты и отметка уезжают своими группами, не
                     * вклиниваясь в цепочку $result[...] создания сделок и
                     * задачи.
                     *
                     * endGroup() здесь обязателен: buffer.queue() регистрирует
                     * ОТЛОЖЕННЫЙ enqueue, и группа без закрытия не уедет во
                     * flush вовсе — отметка просто потерялась бы.
                     */
                    await addressedXo.queue(
                        item.target.hookKey,
                        item.addressed,
                        item.noteInput.responsibleId,
                        item.noteInput.names,
                        buffer,
                    );
                    queueSentMark(item.target);
                    await buffer.endGroup();
                    if (item.decision.mode === 'assign') assigned += 1;
                    else created += 1;
                    completed.push(item.target);
                } catch (error) {
                    // Полгруппы в буфер не пускаем: иначе её хвост уехал бы
                    // со следующей сделкой. Метки нет — дошлёт подстраховка.
                    buffer.discardGroup();
                    const { message } = getErrorDetails(error);
                    failed.push({ hookKey: item.target.hookKey, message });
                    this.logger.warn(
                        `[v2] hook=${item.target.hookKey}: сбой сборки записи — сделка пропущена, подберёт подстраховка (${message})`,
                        {
                            telegram: true,
                            domain,
                            hookKey: item.target.hookKey,
                        },
                    );
                }
            }
            await buffer.flush();
            this.logger.log(
                `Batch result: ${JSON.stringify(buffer.getResults())}`,
            );
            // Только после записи: упавший flush — не завершение, следующий
            // запуск по этим клиентам должен отработать как обычно.
            await gate.markDone([...completed, ...skippedBusy]);

            // ===== Фаза 3: push — напрямую, когда всё уже записано =====
            // Сбой записи в `assign` — push не шлём: «вам поставлен обзвон»
            // без обзвона ввёл бы в заблуждение. В proceed/yield push говорит о
            // закрытии чужой работы, а оно прошло своим батчем в фазе 1.
            const failedKeys = new Set(failed.map(item => item.hookKey));
            for (const item of prepared) {
                if (
                    item.decision.mode === 'assign' &&
                    failedKeys.has(item.target.hookKey)
                ) {
                    continue;
                }
                await notify.send(buildColdStartPushes(item.noteInput));
            }

            this.logger.log('Cold hooks handling finished', {
                telegram: true,
                domain,
                hooksCount,
                targetsCount: targets.length,
                created,
                yielded,
                assigned,
                skippedBusy: skippedBusy.length,
                failed: failed.length,
                repeated: repeated.length,
                redelivered: redelivered.length,
                durationMs: Date.now() - startedAt,
            });
            if (failed.length) {
                this.logger.error(
                    `Cold hooks: ${failed.length} из ${targets.length} сделок окна не обработаны — ` +
                        `${failed.map(f => f.hookKey).join(', ')}; метки «хук отправлен» нет, дошлёт подстраховка`,
                    { telegram: true, domain },
                );
            }
        } catch (err) {
            const { message, stack } = getErrorDetails(err);
            this.logger.error(
                'Error in Cold Hooks Silence Handler Service',
                { domain, hooksCount, durationMs: Date.now() - startedAt },
                message,
            );
            this.logger.error(stack);
        } finally {
            // Хуки окна больше не стоят в очереди — ни выполненные, ни
            // пропущенные, ни упавшие (упавшие дошлёт крон по своей метке).
            await gate.clearPending(hooks ?? {});
        }
    }

    /**
     * Фаза 1 для одной сделки окна: данные события, связи клиента, решение по
     * `force`, закрытие старой работы, план адресного ХО, имена для
     * таймлайна. Любое исключение здесь — сбой ТОЛЬКО этой сделки.
     */
    private async prepareTarget(
        target: ColdTarget,
        ctx: {
            domain: string;
            PortalModel: PortalModel;
            bitrix: BitrixService;
            smarts: ColdSmartInfos;
            collector: ColdRelationsCollectorV2Service;
            closer: ColdRelationsCloserV2Service;
            addressedXo: ColdAddressedXoV2Service;
            prepared: PreparedTarget[];
            incomplete: { target: ColdTarget; note: string }[];
            skippedBusy: ColdTarget[];
            busyStep: ColdBusyClientStep;
            /** Что уже сказали в Telegram за это окно (без повторов). */
            warned: Set<string>;
        },
    ): Promise<void> {
        /*
         * Данные события: запрос ПЕРЕБИВАЕТ карточку. Робот мог не
         * передать их в query (кириллица и '#' ломали URL), тогда
         * берём из полей, которые он заполнил перед вызовом хука.
         */
        /*
         * Поля читаем с ВХОДА ХУКА, а не с вычисленного корня.
         *
         * Различие принципиальное: у входа-сделки с компанией
         * `target.kind` становится 'company' (корнем работы будет
         * компания), но робот-то заполнял `xo_responsible`,
         * `xo_date` и метки НА СДЕЛКЕ. Читать по kind значило бы
         * искать их в карточке компании, ничего не найти и молча
         * отказать в постановке звонка.
         */
        const hookEntityType =
            target.hook.entityType === EnumColdCallEntityType.COMPANY
                ? 'company'
                : 'deal';
        const resolution = resolveColdCallData({
            hook: target.hook,
            entityRow: (hookEntityType === 'company'
                ? target.company
                : target.entryDeal) as Record<string, unknown> | null,
            entityType: hookEntityType,
            portal: ctx.PortalModel,
        });
        if (!resolution.data) {
            /*
             * Round-robin здесь нет (в отличие от lead-to-work), и
             * придумывать ответственного молча нельзя — звонок уехал
             * бы случайному человеку. Объясняем в карточке, чего не
             * хватило и что заполнить, чтобы повторить.
             */
            this.logger.warn(
                `[v2] hook=${target.hookKey}: не хватает данных — ` +
                    resolution.missing.map(item => item.fieldCode).join(', '),
            );
            ctx.incomplete.push({
                target,
                note: buildColdCallMissingNote(resolution.missing),
            });
            return;
        }
        const resolved: ResolvedColdTarget = {
            ...target,
            hook: resolution.data,
        };
        if (resolved.hook.busyMode) {
            // Откуда режим (запрос или поле) — видно в журнале до решения.
            this.logger.log(
                `[v2] hook=${resolved.hookKey} ${this.describe(resolved)}: ` +
                    `busy=${resolved.hook.busyMode} | ${resolution.signals.join('; ')}`,
            );
            this.warnBusyFieldStale(ctx, hookEntityType, resolution.signals);
        }
        const relations = await ctx.collector.collect(resolved, ctx.smarts);
        /*
         * Клиент в работе (`busy=skip` / `assign`): решаем ДО `force` и до
         * закрытия — в обоих режимах чужая работа не трогается. `skipped` —
         * пояснение в карточку запуска и метка «хук отправлен» общим путём
         * `incomplete`; `assign` — обычная запись, но на работающего и без
         * закрытия: `closed` пуст, сохраняемая основная — его.
         */
        const verdict = await ctx.busyStep.decide(resolved, relations);
        if (verdict.kind === 'skipped') {
            ctx.incomplete.push({ target, note: verdict.note });
            ctx.skippedBusy.push(target);
            return;
        }
        if (verdict.kind === 'assign') {
            const names = await this.userNames.resolve(ctx.domain, ctx.bitrix, [
                verdict.workerId,
                Number(verdict.target.hook.created),
            ]);
            const closed: ColdCloseResult = {
                closedDealIds: [],
                completedTaskIds: [],
                closedPresIds: [],
                closedZprIds: [],
                preservedBaseDeal: verdict.baseDeal,
                reopenedBaseDealId: null,
            };
            ctx.prepared.push({
                target: verdict.target,
                decision: verdict.decision,
                closed,
                addressed: EMPTY_ADDRESSED_XO_PLAN,
                noteInput: {
                    domain: ctx.domain,
                    target: verdict.target,
                    decision: verdict.decision,
                    closed,
                    responsibleId: verdict.workerId,
                    names,
                },
            });
            return;
        }
        const responsibleId = Number(resolved.hook.responsible);
        const decision = decideColdStart({
            force: resolved.hook.force,
            responsibleId,
            ignoreResponsibleIds:
                verdict.kind === 'free' ? verdict.inactiveResponsibleIds : [],
            entryDealId: resolved.entryDeal
                ? Number(resolved.entryDeal.ID)
                : null,
            openBaseDeals: relations.openBaseDeals,
        });
        this.logger.log(
            `[v2] hook=${resolved.hookKey} ${this.describe(resolved)}: ` +
                `${decision.reason} | ${resolution.signals.join('; ')}`,
        );
        const closed = await ctx.closer.close(resolved, relations, decision);
        /*
         * Адресный ХО: лиды и контакты клиента — новому ответственному.
         * Уступили чужой работе — ничего не трогаем, читать незачем.
         * Чтение здесь, в фазе 1: внутри уходит batch контактов.
         */
        const addressed =
            decision.mode === 'proceed'
                ? await ctx.addressedXo.load(
                      resolved,
                      relations,
                      closed.preservedBaseDeal,
                  )
                : EMPTY_ADDRESSED_XO_PLAN;
        const names = await this.userNames.resolve(ctx.domain, ctx.bitrix, [
            responsibleId,
            ...ColdAddressedXoV2Service.responsibleIds(addressed),
            ...decision.foreign.map(item => item.responsibleId),
            ...(decision.takenEntry ? [decision.takenEntry.responsibleId] : []),
        ]);
        ctx.prepared.push({
            target: resolved,
            decision,
            closed,
            addressed,
            noteInput: {
                domain: ctx.domain,
                target: resolved,
                decision,
                closed,
                responsibleId,
                names,
            },
        });
    }

    /**
     * Как назвать новую основную сделку (`xo_start_base_deal_title`).
     * Портал выключил названия совсем (`base_deal_title_assign`) — Битрикс,
     * что бы ни стояло в настройке запуска ХО. Настройки не прочитались —
     * работа важнее названия: как раньше, сделку назовёт Битрикс.
     */
    private async baseDealTitleMode(domain: string): Promise<string> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            if (settings.baseDealTitleAssign === false) {
                return XO_START_BASE_DEAL_TITLE_MODE.default;
            }
            return settings.xoStartBaseDealTitle;
        } catch (error) {
            this.logger.warn(
                `[v2] настройки запуска ХО не прочитаны — название новой основной ставит Битрикс (${getErrorDetails(error).message})`,
                { domain },
            );
            return XO_START_BASE_DEAL_TITLE_MODE.default;
        }
    }

    /**
     * Компания и контакты переходят к ответственному обзвона
     * (`xo_start_company_follows_responsible`, по умолчанию да). Настройки
     * не прочитались — как по умолчанию.
     */
    private async companyFollowsResponsible(domain: string): Promise<boolean> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return settings.xoStartCompanyFollowsResponsible !== false;
        } catch (error) {
            this.logger.warn(
                `[v2] настройки запуска ХО не прочитаны — компания и контакты переходят к ответственному обзвона, как по умолчанию (${getErrorDetails(error).message})`,
                { domain },
            );
            return true;
        }
    }

    /**
     * Настройки режима «клиент в работе → поставить работающему»
     * (`xo_start_busy_*`). Не прочитались — дефолты схемы: вторую задачу
     * ХО не ставить, основную в «Холодные» не возвращать.
     */
    private async busyClientOptions(
        domain: string,
    ): Promise<ColdBusyClientOptions> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return {
                duplicateTask: toXoStartBusyDuplicateTask(
                    settings.xoStartBusyDuplicateTask,
                ),
                resetBaseStage: settings.xoStartBusyResetBaseStage === true,
            };
        } catch (error) {
            this.logger.warn(
                `[v2] настройки запуска ХО не прочитаны — режим «клиент в работе» по умолчанию (${getErrorDetails(error).message})`,
                { domain },
            );
            return COLD_BUSY_CLIENT_DEFAULT_OPTIONS;
        }
    }

    /**
     * Режим «клиент в работе» задан в запросе, а поля «ОП ХО: клиент в
     * работе» на портале нет: из карточки режим не прочитать, и досылка
     * подстраховкой пойдёт по force (alfacentr: force=Y — забирать). Один
     * раз на окно, в Telegram.
     */
    private warnBusyFieldMissing(
        domain: string,
        PortalModel: PortalModel,
        targets: readonly ColdTarget[],
    ): void {
        const usesBusy = targets.some(
            target => target.hook.busy || String(target.hook.skipBusy) === 'Y',
        );
        if (!usesBusy) return;
        // Только сущности, с которых в этом окне запускали: БП alfacentr идёт
        // по компании, и отсутствие поля на сделке его не касается.
        const entities = [
            ...new Set(
                targets.map(target =>
                    target.hook.entityType === EnumColdCallEntityType.COMPANY
                        ? ('company' as const)
                        : ('deal' as const),
                ),
            ),
        ];
        const missing = entities.filter(entity =>
            new XoIntentModel(PortalModel, entity)
                .missingIntentFields()
                .includes(XO_INTENT_FIELD_CODES.busyMode),
        );
        if (!missing.length) return;
        this.logger.warn(
            `[v2] поле «ОП ХО: клиент в работе» (op_xo_busy_mode) не установлено на ${missing.join(', ')}: ` +
                'режим из карточки не читается — подстраховка и реанимация дошлют обзвон по force. ' +
                'Установите поле кнопкой полей ХО.',
            { telegram: true, domain },
        );
    }

    /**
     * Режим прочитан из поля по канонному имени, а в слепке портала поля
     * нет (поставили руками, слепок не обновлён): работает, но хрупко —
     * сброс и диагностика идут по слепку. Один раз на окно и сущность.
     */
    private warnBusyFieldStale(
        ctx: { domain: string; warned: Set<string> },
        entity: 'company' | 'deal',
        signals: readonly string[],
    ): void {
        const checks: Array<{ match: string; key: string; text: string }> = [
            {
                match: 'по канону',
                key: `busy-canon:${entity}`,
                text:
                    `поле «ОП ХО: клиент в работе» (op_xo_busy_mode) есть на ${entity}, но его нет в слепке портала — ` +
                    'режим прочитан по канонному имени поля. Обновите поля портала в админке (синхронизация).',
            },
            {
                match: 'неизвестное значение',
                key: `busy-unknown:${entity}`,
                text:
                    `в поле «ОП ХО: клиент в работе» на ${entity} нераспознанное значение — прочитано как обход (skip). ` +
                    'Допустимые значения: take / skip / assign; проверьте БП.',
            },
        ];
        for (const check of checks) {
            if (!signals.some(signal => signal.includes(check.match))) continue;
            if (ctx.warned.has(check.key)) continue;
            ctx.warned.add(check.key);
            this.logger.warn(`[v2] ${check.text}`, {
                telegram: true,
                domain: ctx.domain,
            });
        }
    }

    /** `assign` — работу клиента не трогаем; иначе обычный старт. */
    private flowOptions(
        decision: ColdStartDecision,
        busy: ColdBusyClientOptions,
    ): ColdFlowOptions {
        return decision.mode === 'assign'
            ? { keepWork: true, resetBaseStage: busy.resetBaseStage }
            : COLD_FLOW_DEFAULT_OPTIONS;
    }

    /**
     * «ОП Текущая история работы» в формате старого приложения
     * (`with_op_history_legacy`): там холодный обзвон поле не трогал.
     * Настройки не прочитались — пишем, как в новом формате.
     */
    private async opHistoryLegacy(domain: string): Promise<boolean> {
        try {
            const settings = await this.appSettings.resolve(
                domain,
                EnumPortalAppCode.eventSales,
            );
            return Boolean(settings.withOpHistoryLegacy);
        } catch {
            return false;
        }
    }

    private describe(target: ColdTarget): string {
        return target.kind === 'company'
            ? `company=${target.companyId}${target.entryDeal ? ` entryDeal=${target.entryDeal.ID}` : ''}`
            : `deal=${target.entryDeal?.ID} root=${target.rootDealId ?? '-'}`;
    }
}
