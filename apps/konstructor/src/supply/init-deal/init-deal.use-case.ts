import { Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { InitDealDto, SupplyInitDealFlow } from './dto/init-deal.dto';
import { SupplyDealFlowService } from './services/supply-deal-flow.service';
import { resolveInitDealFlow } from './lib/resolve-init-deal-flow';
import { INIT_DEAL_RPA_FIELD } from './lib/init-deal-rpa-fields';
import {
    InitDealRpaRef,
    initDealRpaLink,
    parseInitDealDocumentId,
} from './lib/init-deal-job';
import {
    decideAfterVerify,
    decideInitDealStart,
    emptyInitDealProgress,
    INIT_DEAL_STEP_TITLE,
    InitDealProgress,
    InitDealStep,
    planInitDealStep,
} from './lib/init-deal-progress';
import { InitDealRpaMarkers } from './services/init-deal-rpa-markers';
import { InitDealProgressStore } from './services/init-deal-progress.store';

import { PBXService } from '@lib/pbx';
import {
    BitrixService,
    EBXEntity,
    IBXDeal,
    IBXItem,
    IBxRpaItem,
} from '@lib/bitrix';
import {
    IPDeal,
    IPSmart,
    IRPA,
} from '@lib/portal-lib/portal/interfaces/portal.interface';
import { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { CopyInnerDealService } from './services/copy-inner-deal.service';
import { RpaCommentHelper } from '../init-supply/services/rpa-timeline-comment/lib/rpa-comment-helper.service';
import { addRpaComment } from '../init-supply/services/rpa-timeline-comment/lib/rpa-comment.writer';
import { CopyProductRowsService } from './services/copy-product-rows.service';
import { CopyComplectVariantsService } from './services/copy-complect-variants.service';
import { ComplectVariantLifecycleService } from '../../modules/complect-variant-lifecycle';
import { InnerDealService } from '../../modules/inner-deal/services/inner-deal.service';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import {
    EnumOrkEventAction,
    EnumOrkEventType,
    OrkHistoryBxListService,
} from '@lib/portal-lib/pbx/pbx-ork-history-bx-list';

dayjs.extend(utc);
dayjs.extend(timezone);

/** Файловое поле Bitrix: пара [имя файла, base64]. */
interface BitrixFileFieldValue {
    fileData: [string, string];
}

/**
 * Значение, пригодное для записи в поле сделки. Файловый вариант в IBXDeal не
 * описан, поэтому union объявлен здесь, а присваивание идёт через один
 * локальный каст на границе с библиотекой.
 */
type DealFieldValue =
    | string
    | number
    | boolean
    | string[]
    | number[]
    | BitrixFileFieldValue
    | undefined;

/** Элемент справочника, у которого есть человекочитаемое имя. */
const isNamedItem = (value: unknown): value is { name: string } =>
    typeof value === 'object' &&
    value !== null &&
    'name' in value &&
    typeof (value as { name: unknown }).name === 'string';

/** URL файла Bitrix: в RPA он приезжает то как urlMachine, то как downloadUrl. */
const getBitrixFileUrl = (value: unknown): string | null => {
    if (typeof value !== 'object' || value === null) {
        return null;
    }
    const file = value as { urlMachine?: unknown; downloadUrl?: unknown };
    const url = file.urlMachine ?? file.downloadUrl;
    return typeof url === 'string' && url !== '' ? url : null;
};

/**
 * Сколько минут ДО начала создания сделка ещё считается «нашей» при поиске
 * после неизвестного исхода: часы сервера и портала расходятся на секунды.
 */
const CREATED_SLACK_MINUTES = 2;

type DealRow = Record<string, unknown>;

/** Итог прогона — в лог процессора и в тесты. */
export type InitDealResult =
    | { status: 'created' | 'resumed'; dealId: number }
    | { status: 'already-done'; dealId: number | null }
    | {
          status: 'manual';
          dealId: number | null;
          steps: InitDealStep[];
          reason: string;
      }
    | { status: 'invalid'; reason: string };

/** Всё, что прогон знает о заявке, — собирается один раз. */
interface InitDealContext {
    domain: string;
    ref: InitDealRpaRef;
    bitrix: BitrixService;
    portalModel: PortalModel;
    rpa: IBxRpaItem;
    portalDeal: IPDeal;
    portalRpa: IRPA | undefined;
    companyId: number | null;
    oldDealId: number | null;
    responsibleId: number;
    flow: SupplyInitDealFlow;
    /** «Комплект на будущий период» заполнен и смарт установлен. */
    hasOfferSmart: boolean;
    offerSmartRawId: unknown;
    offerServicePortalSmart: IPSmart | undefined;
    /** Элемент смарта «предложение на будущий период» (только перезаключение). */
    serviceSmartId: number | null;
    supplyFlow: SupplyDealFlowService;
    markers: InitDealRpaMarkers;
}

/** Прогон шагов по конкретной сделке. */
interface InitDealRun {
    dealId: number;
    progress: InitDealProgress;
    /** Сделка существовала до прогона: товары сверяются со строками сделки. */
    resume: boolean;
    /** Шаги, которые этот прогон отдал людям. */
    manual: InitDealStep[];
}

/**
 * Создание сервисной сделки по закрытой заявке RPA «Поставка».
 *
 * ИДЕМПОТЕНТЕН (README модуля): id сделки сразу после crm.deal.add уходит в
 * журнал и в поле заявки «Сервисная сделка», каждый шаг отмечается в
 * журнале. Повтор джобы, второй вызов робота и подстраховка доделывают
 * незаконченное и второй сделки не создают; «Сделка заведена» — конец.
 */
@Injectable()
export class InitDealUseCase {
    private readonly logger = new Logger(InitDealUseCase.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly copyInnerDealService: CopyInnerDealService,
        private readonly orkHistoryBxListService: OrkHistoryBxListService,
        private readonly dispatcher: QueueDispatcherService,
        private readonly innerDealService: InnerDealService,
        private readonly progressStore: InitDealProgressStore,
    ) {}

    async execute(dto: InitDealDto): Promise<InitDealResult> {
        const domain = dto.auth.domain;
        const ref = parseInitDealDocumentId(dto.document_id);
        if (!ref) {
            const reason = `не разобрать document_id ${JSON.stringify(dto.document_id)}`;
            this.logger.error(
                `init-deal ${domain}: ${reason} — проверьте вебхук робота заявки «Поставка»`,
                { telegram: true, domain },
            );
            return { status: 'invalid', reason };
        }

        const { bitrix, PortalModel } = await this.pbx.init(domain);
        const rpaResponse = await bitrix.rpaItem.get({
            typeId: ref.typeId,
            id: ref.itemId,
        });
        const rpa = rpaResponse.result.item;

        const markers = new InitDealRpaMarkers(bitrix, PortalModel, ref);
        const missing = markers.missing();
        if (missing.length) {
            this.logger.warn(
                `init-deal ${domain}: на RPA «Поставка» нет полей ${missing.join(', ')} — повтор опирается только на журнал`,
            );
        }
        const state = markers.read(rpa);
        const stored = await this.progressStore.loadProgress(domain, ref);
        const start = decideInitDealStart({
            rpaDone: state.done,
            rpaDealId: state.serviceDealId,
            progress: stored,
        });

        if (start.kind === 'done') {
            const dealId = state.serviceDealId ?? stored?.dealId ?? null;
            this.logger.log(
                `init-deal ${domain}: заявка ${ref.typeId}:${ref.itemId} — сделка ${dealId ?? '?'} уже заведена, повтор пропущен`,
            );
            return { status: 'already-done', dealId };
        }

        if (!state.queuedAt) {
            // Робот отметку не поставил — ставим сами: подстраховка увидит
            // заявку, если эта джоба не доедет до конца.
            await this.safeMark(domain, markers, { queuedAt: new Date() });
        }

        const ctx = this.prepare(
            domain,
            ref,
            bitrix,
            PortalModel,
            rpa,
            markers,
            dto.flow ?? stored?.flow ?? undefined,
        );

        let run: InitDealRun;
        switch (start.kind) {
            case 'resume': {
                const progress: InitDealProgress = start.progress ?? {
                    ...emptyInitDealProgress(),
                    dealId: start.dealId,
                    rpaLinked: state.serviceDealId === start.dealId,
                    flow: ctx.flow,
                    partial: true,
                };
                run = {
                    dealId: start.dealId,
                    progress,
                    resume: true,
                    manual: [],
                };
                break;
            }
            case 'adopt': {
                if (await this.dealExists(bitrix, start.dealId)) {
                    run = await this.adopt(ctx, start.dealId, start.progress);
                } else {
                    this.logger.warn(
                        `init-deal ${domain}: сделка ${start.dealId} из журнала удалена — заводим новую`,
                    );
                    run = await this.create(ctx);
                }
                break;
            }
            case 'verify-created': {
                const found = await this.findCreatedDeals(ctx, start.startedAt);
                const verdict = decideAfterVerify(found);
                if (verdict.kind === 'manual') {
                    return this.handOver(ctx, stored, null, [], verdict.reason);
                }
                run =
                    verdict.kind === 'adopt'
                        ? await this.adopt(ctx, verdict.dealId, {
                              ...(stored ?? emptyInitDealProgress()),
                              dealId: verdict.dealId,
                          })
                        : await this.create(ctx);
                break;
            }
            case 'create':
                run = await this.create(ctx);
                break;
        }

        await this.runSteps(ctx, run);

        if (run.manual.length) {
            return this.handOver(
                ctx,
                run.progress,
                run.dealId,
                run.manual,
                'по существующей сделке не известно, прошли ли эти шаги, — повторять вслепую нельзя',
            );
        }

        const doneAt = new Date();
        await markers.write({
            doneAt,
            ...(run.progress.rpaLinked ? {} : { serviceDealId: run.dealId }),
        });
        run.progress.rpaLinked = Boolean(markers.fields.serviceDeal);
        run.progress.doneAt = doneAt.toISOString();
        run.progress.manual = null;
        await this.progressStore.saveProgress(domain, ref, run.progress);

        this.logger.log(
            `init-deal ${domain}: заявка ${ref.typeId}:${ref.itemId} → сделка ${run.dealId} заведена${run.resume ? ' (доделана повтором)' : ''}`,
        );
        return {
            status: run.resume ? 'resumed' : 'created',
            dealId: run.dealId,
        };
    }

    /** Сведения заявки, которые нужны и созданию, и шагам. */
    private prepare(
        domain: string,
        ref: InitDealRpaRef,
        bitrix: BitrixService,
        portalModel: PortalModel,
        rpa: IBxRpaItem,
        markers: InitDealRpaMarkers,
        explicitFlow: SupplyInitDealFlow | undefined,
    ): InitDealContext {
        const offerServicePortalSmart =
            portalModel.getSmartByType('service_offer');
        const offerSmartEntityType = offerServicePortalSmart?.entityTypeId;
        const offerSmartInRpaId = portalModel.getRpaFieldBitrixIdByCode(
            'supply',
            INIT_DEAL_RPA_FIELD.serviceOfferSmart,
        );
        const offerSmartRawId: unknown = offerSmartInRpaId
            ? rpa[offerSmartInRpaId]
            : undefined;
        const hasOfferSmart = Boolean(offerSmartRawId && offerSmartEntityType);
        const flow: SupplyInitDealFlow = resolveInitDealFlow({
            explicit: explicitFlow,
            isExtension: this.getIsExtensionFromRpa(rpa, portalModel),
            hasOfferSmart,
        });
        const serviceSmartId =
            flow === 'renewal' && hasOfferSmart && offerServicePortalSmart
                ? Number(offerSmartRawId) || null
                : null;

        return {
            domain,
            ref,
            bitrix,
            portalModel,
            rpa,
            portalDeal: portalModel.getDeal(),
            portalRpa: portalModel.getRpaByCode('supply'),
            companyId: this.getCompanyIdFromRpa(rpa, portalModel),
            oldDealId: this.getDealIdFromRpa(rpa, portalModel),
            responsibleId: this.getResponsibleIdFromRpa(rpa, portalModel) || 1,
            flow,
            hasOfferSmart,
            offerSmartRawId,
            offerServicePortalSmart,
            serviceSmartId,
            supplyFlow: new SupplyDealFlowService(bitrix, portalModel),
            markers,
        };
    }

    /**
     * crm.deal.add без автоповтора библиотеки: Битрикс мог создать сделку и
     * не успеть ответить, а повтор создал бы вторую. Момент начала уходит в
     * журнал заранее — по нему следующий прогон найдёт сделку, если ответа
     * не было.
     */
    private async create(ctx: InitDealContext): Promise<InitDealRun> {
        const progress: InitDealProgress = {
            ...emptyInitDealProgress(),
            flow: ctx.flow,
            dealCreateStartedAt: new Date().toISOString(),
        };
        await this.progressStore.saveProgress(ctx.domain, ctx.ref, progress);

        const dealValues = await this.buildDealValues(ctx);
        const response = await ctx.bitrix.deal.set(dealValues, undefined, {
            retries: 0,
        });
        const dealId = Number(response?.result);
        if (!Number.isInteger(dealId) || dealId <= 0) {
            throw new Error(
                `crm.deal.add не вернул id сделки: ${JSON.stringify(response?.result)}`,
            );
        }
        progress.dealId = dealId;
        await this.progressStore.saveProgress(ctx.domain, ctx.ref, progress);
        await this.linkDeal(ctx, progress, dealId);
        return { dealId, progress, resume: false, manual: [] };
    }

    /** Сделка уже есть, а в заявке её нет: записываем и доделываем шаги. */
    private async adopt(
        ctx: InitDealContext,
        dealId: number,
        progress: InitDealProgress,
    ): Promise<InitDealRun> {
        this.logger.warn(
            `init-deal ${ctx.domain}: заявка ${ctx.ref.typeId}:${ctx.ref.itemId} — сделка ${dealId} уже создана, вторую не создаём`,
        );
        progress.dealId = dealId;
        progress.rpaLinked = false;
        await this.linkDeal(ctx, progress, dealId);
        return { dealId, progress, resume: true, manual: [] };
    }

    /**
     * Id сделки — в «Сервисная сделка» сразу после создания. Не записалось —
     * прогон идёт дальше: id уже в журнале, и в конце его допишут вместе с
     * «Сделка заведена».
     */
    private async linkDeal(
        ctx: InitDealContext,
        progress: InitDealProgress,
        dealId: number,
    ): Promise<void> {
        try {
            progress.rpaLinked = await ctx.markers.write({
                serviceDealId: dealId,
            });
        } catch (error) {
            this.logger.warn(
                `init-deal ${ctx.domain}: id сделки ${dealId} не записан в заявку — ${(error as Error).message}`,
            );
        }
        await this.progressStore.saveProgress(ctx.domain, ctx.ref, progress);
    }

    private async runSteps(
        ctx: InitDealContext,
        run: InitDealRun,
    ): Promise<void> {
        const { bitrix, domain, ref } = ctx;
        const newDealId = run.dealId;

        if (ctx.portalRpa) {
            const portalRpa = ctx.portalRpa;
            await this.step(ctx, run, 'files', async () => {
                const dealValuesFromFiles =
                    await this.getDealFieldValuesFromRpa(
                        ctx.rpa,
                        portalRpa,
                        ctx.portalDeal,
                        bitrix,
                        true,
                    );
                // файлы льём по одному: batch не кодирует их корректно
                for (const key in dealValuesFromFiles) {
                    await bitrix.deal.update(newDealId, {
                        [key]: dealValuesFromFiles[key],
                    });
                }
            });
            await this.step(ctx, run, 'rpa-comment', async () => {
                await addRpaComment(bitrix, {
                    typeId: ref.typeId,
                    itemId: ref.itemId,
                    title:
                        ctx.flow === 'renewal'
                            ? 'Перезаключение: Новая Сделка'
                            : 'Поставка: Новая Сделка',
                    description: this.getCommentRpaMessage(domain, newDealId),
                });
            });
            await this.step(ctx, run, 'deal-comment', async () => {
                await bitrix.timeline.addTimelineComment({
                    ENTITY_ID: newDealId,
                    ENTITY_TYPE: EBXEntity.DEAL,
                    COMMENT: this.getCommentEntityMessage(
                        domain,
                        ref.typeId,
                        ref.itemId,
                    ),
                    AUTHOR_ID: '1',
                });
            });
        }

        const productRowService = new CopyProductRowsService(
            ctx.oldDealId ?? 0,
            newDealId,
            bitrix,
        );
        const copyProducts = async (copy: () => Promise<unknown>) => {
            // Повтор по существующей сделке: строки уже есть — их скопировал
            // прошлый прогон или поправил человек, второй раз не льём.
            if (run.resume && (await productRowService.targetHasRows())) {
                this.logger.log(
                    `init-deal ${domain}: в сделке ${newDealId} уже есть товары — копирование пропущено`,
                );
                return;
            }
            await copy();
        };

        if (ctx.flow === 'renewal') {
            const serviceSmartId = ctx.serviceSmartId;
            const offerSmart = ctx.offerServicePortalSmart;
            if (serviceSmartId && offerSmart) {
                await this.step(ctx, run, 'products', () =>
                    copyProducts(() =>
                        productRowService.copyProductFromSmartToDeal(
                            serviceSmartId,
                            offerSmart,
                        ),
                    ),
                );
            }
            // слепок конструктора — из смарта «предложение на будущий период»,
            // с фолбэком на базовую сделку: смарт мог быть собран не конструктором
            await this.step(ctx, run, 'snapshot', async () => {
                await this.copyInnerDealService.copyFromServiceSmart(
                    { serviceSmartId, baseDealId: ctx.oldDealId },
                    newDealId,
                    domain,
                    ctx.responsibleId,
                );
            });
        } else {
            const oldDealId = ctx.oldDealId;
            if (oldDealId) {
                await this.step(ctx, run, 'products', () =>
                    copyProducts(() =>
                        productRowService.copyProductFromDealToDeal(),
                    ),
                );
                await this.step(ctx, run, 'snapshot', async () => {
                    await this.copyInnerDealService.copyFromBaseDeal(
                        oldDealId,
                        newDealId,
                        domain,
                        ctx.responsibleId,
                    );
                });
            }
            // поставка передаёт клиента в сервис: ответственные и номер АРМ
            await this.step(ctx, run, 'participants', () =>
                ctx.supplyFlow.updateParticipants(ctx.rpa),
            );
        }

        // Вместе со сделкой переезжают ВСЕ собранные наборы комплектов, а не
        // один: у каждого может быть свой договор, в том числе другого типа.
        // Смарт не установлен или вариантов нет — шаг проходит вхолостую.
        // Повтор защищён внутри: варианты уже в новой сделке — перенос пропущен.
        const oldDealId = ctx.oldDealId;
        if (oldDealId) {
            await this.step(ctx, run, 'variants', async () => {
                const variantsService = new CopyComplectVariantsService(
                    bitrix,
                    ctx.portalModel,
                    this.innerDealService,
                );
                const variantsResult = await variantsService.copy(
                    domain,
                    oldDealId,
                    newDealId,
                    ctx.responsibleId,
                );
                await this.closeSourceVariants(
                    domain,
                    bitrix,
                    ctx.portalModel,
                    {
                        movedSourceIds: variantsResult.movedSourceIds,
                        notMovedSourceIds: variantsResult.notMovedSourceIds,
                    },
                );
            });
        }
        // Задачи ОРК живут в event-service — отдаём их туда джобой, как только
        // поставка доехала до сервисной сделки.
        await this.step(ctx, run, 'ork-tasks', async () => {
            await this.dispatcher.dispatch(
                QueueNames.SERVICE_ORK_TASKS,
                JobNames.SERVICE_ORK_SUPPLY_TASKS,
                {
                    domain,
                    rpaTypeId: ref.typeId,
                    rpaId: ref.itemId,
                    dealId: newDealId,
                },
            );
        });

        if (ctx.flow !== 'renewal') {
            // история ОРК ведётся по событию «перезаключение»; у поставки его нет
            return;
        }

        await this.step(ctx, run, 'ork-history', async () => {
            const elementCode = `ork_pere_contract_${ctx.oldDealId}_${ctx.responsibleId}`;
            await this.orkHistoryBxListService.setOrkHistoryBxListItem(domain, {
                type: EnumOrkEventType.et_ork_pere_contract,
                action: EnumOrkEventAction.ea_ork_done,
                responsibleId: ctx.responsibleId,
                elementCode,
                companyId: Number(ctx.companyId),
                dealId: newDealId,
            });
        });
    }

    /**
     * Шаг с отметками в журнале: начат → прошёл / упал. Что делать с шагом
     * при повторе, решает {@link planInitDealStep}. Ошибка шага роняет
     * прогон: джоба повторится и продолжит с этого шага.
     */
    private async step(
        ctx: InitDealContext,
        run: InitDealRun,
        step: InitDealStep,
        action: () => Promise<unknown>,
    ): Promise<void> {
        const plan = planInitDealStep(step, run.progress);
        if (plan === 'skip') return;
        if (plan === 'manual') {
            run.manual.push(step);
            return;
        }
        const mark = (state: 'started' | 'failed' | 'done', error?: string) => {
            run.progress.steps[step] = {
                state,
                at: new Date().toISOString(),
                ...(error ? { error } : {}),
            };
            return this.progressStore.saveProgress(
                ctx.domain,
                ctx.ref,
                run.progress,
            );
        };
        await mark('started');
        try {
            await action();
        } catch (error) {
            await mark('failed', (error as Error).message);
            throw error;
        }
        await mark('done');
    }

    /**
     * Повторять нельзя — отдаём людям: отметка в журнале останавливает
     * подстраховку, сообщение в Telegram говорит, что проверить.
     */
    private async handOver(
        ctx: InitDealContext,
        progress: InitDealProgress | null,
        dealId: number | null,
        steps: InitDealStep[],
        reason: string,
    ): Promise<InitDealResult> {
        const journal = progress ?? {
            ...emptyInitDealProgress(),
            flow: ctx.flow,
        };
        journal.manual = { at: new Date().toISOString(), steps, reason };
        if (dealId && !journal.rpaLinked) {
            await this.linkDeal(ctx, journal, dealId);
        }
        await this.progressStore.saveProgress(ctx.domain, ctx.ref, journal);

        const what = steps.length
            ? `не повторены шаги: ${steps.map(step => INIT_DEAL_STEP_TITLE[step]).join('; ')}`
            : 'сделка не создана';
        const deal = dealId
            ? `сделка https://${ctx.domain}/crm/deal/details/${dealId}/`
            : 'сделки нет';
        this.logger.warn(
            `init-deal ${ctx.domain}: заявка «Поставка» ${initDealRpaLink(ctx.domain, ctx.ref)} — ручная проверка. ${deal}; ${what}. Причина: ${reason}. После проверки поставьте в заявке «Сделка заведена».`,
            { telegram: true, domain: ctx.domain },
        );
        return { status: 'manual', dealId, steps, reason };
    }

    /** Сделка жива (не удалена). */
    private async dealExists(
        bitrix: BitrixService,
        dealId: number,
    ): Promise<boolean> {
        const response = (await bitrix.deal.getList(
            { ID: dealId } as unknown as Partial<IBXDeal>,
            ['ID'],
        )) as { result?: DealRow[] | null } | null | undefined;
        return (response?.result ?? []).some(row => Number(row.ID) === dealId);
    }

    /**
     * Сервисные сделки компании, созданные после начала прошлого создания.
     * null — компании в заявке нет, искать не по чему.
     */
    private async findCreatedDeals(
        ctx: InitDealContext,
        startedAt: string,
    ): Promise<number[] | null> {
        if (!ctx.companyId) return null;
        const category = ctx.portalDeal.categories.find(
            item => item.code === 'service_base',
        );
        const since = dayjs(startedAt)
            .subtract(CREATED_SLACK_MINUTES, 'minute')
            .tz(ctx.portalModel.getTimezone())
            .format('YYYY-MM-DDTHH:mm:ssZ');
        const filter: Record<string, unknown> = {
            COMPANY_ID: ctx.companyId,
            '>=DATE_CREATE': since,
            ...(category?.bitrixId ? { CATEGORY_ID: category.bitrixId } : {}),
        };
        const response = (await ctx.bitrix.deal.getList(
            filter as unknown as Partial<IBXDeal>,
            ['ID'],
        )) as { result?: DealRow[] | null } | null | undefined;
        return (response?.result ?? [])
            .map(row => Number(row.ID))
            .filter(id => Number.isInteger(id) && id > 0);
    }

    /** Поля новой сделки: RPA, смарт перезаключения, базовая сделка. */
    private async buildDealValues(
        ctx: InitDealContext,
    ): Promise<Partial<IBXDeal>> {
        const { bitrix, rpa, portalDeal } = ctx;
        let dealValues = {} as Partial<IBXDeal>;

        if (
            ctx.flow === 'renewal' &&
            ctx.hasOfferSmart &&
            ctx.offerServicePortalSmart
        ) {
            const offerSmartResponse = await bitrix.item.get(
                String(ctx.offerSmartRawId),
                String(ctx.offerServicePortalSmart.entityTypeId),
            );
            const offerSmart = offerSmartResponse.result.item;
            const dealValuesFromOfferSmart =
                await this.getDealValuesFromOfferSmart(
                    offerSmart,
                    ctx.offerServicePortalSmart,
                    portalDeal,
                    bitrix,
                );
            dealValues = { ...dealValues, ...dealValuesFromOfferSmart };
        }
        if (ctx.portalRpa) {
            const dealValuesFromRpa = await this.getDealFieldValuesFromRpa(
                rpa,
                ctx.portalRpa,
                portalDeal,
                bitrix,
                false,
            );
            dealValues = { ...dealValues, ...dealValuesFromRpa };
        }

        const targetCategoryDeal = portalDeal.categories.find(
            category => category.code === 'service_base',
        );
        dealValues.CATEGORY_ID = targetCategoryDeal?.bitrixId;
        dealValues.COMPANY_ID = ctx.companyId?.toString() || '';
        dealValues.ASSIGNED_BY_ID = ctx.responsibleId?.toString() || '';

        if (ctx.flow === 'supply') {
            const supplyFlow = ctx.supplyFlow;
            dealValues = {
                ...dealValues,
                ...supplyFlow.buildSupplyOnlyValues(rpa),
            };
            if (ctx.oldDealId) {
                // значения базовой сделки — только те, которых ещё нет: RPA свежее
                dealValues = {
                    ...dealValues,
                    ...(await supplyFlow.buildBaseDealValues(
                        ctx.oldDealId,
                        dealValues,
                    )),
                };
            }
            dealValues = {
                ...dealValues,
                ...supplyFlow.buildClearedDocumentValues(),
            };
            const stageId = supplyFlow.resolveStageId(rpa);
            if (stageId) {
                dealValues.STAGE_ID = stageId;
            }
        }
        return dealValues;
    }

    /** Отметка в заявке, без которой прогон обойдётся. */
    private async safeMark(
        domain: string,
        markers: InitDealRpaMarkers,
        values: { queuedAt: Date },
    ): Promise<void> {
        try {
            await markers.write(values);
        } catch (error) {
            this.logger.warn(
                `init-deal ${domain}: отметка «Отправлена в очередь» не записана — ${(error as Error).message}`,
            );
        }
    }

    /**
     * Судьба вариантов исходной сделки: уехавшие → «Успех», оставшиеся →
     * «Не состоялся».
     *
     * Единственное место, где судьба вообще известна: дальше по коду исходные
     * элементы не фигурируют. Шаг best-effort — сам по себе он ничего не
     * создаёт, поэтому его падение (нет прав на смарт, выключены стадии,
     * Битрикс отдал 500) не должно ронять робота: сделка уже создана, и
     * повторный прогон ничего не починит, а только наплодит дублей.
     */
    private async closeSourceVariants(
        domain: string,
        bitrix: BitrixService,
        portalModel: PortalModel,
        variants: { movedSourceIds: number[]; notMovedSourceIds: number[] },
    ): Promise<void> {
        if (
            !variants.movedSourceIds.length &&
            !variants.notMovedSourceIds.length
        ) {
            return;
        }
        try {
            const lifecycle = new ComplectVariantLifecycleService(
                bitrix,
                portalModel,
            );
            await lifecycle.markSuccess(domain, variants.movedSourceIds);
            await lifecycle.markRejected(domain, variants.notMovedSourceIds);
        } catch (error) {
            this.logger.warn(
                `${domain}: стадии вариантов не проставлены — ${(error as Error).message}`,
            );
        }
    }

    /** Запись таймлайна RPA — BB-код (HTML там больше не показывается). */
    private getCommentRpaMessage(domain: string, newDealId: number) {
        const link = `https://${domain}/crm/deal/details/${newDealId}/`;
        return RpaCommentHelper.getLink(link, 'Сделка создана');
    }
    private getCommentEntityMessage(
        domain: string,
        rpaTypeId: number,
        rpaId: number,
    ) {
        const link = `https://${domain}/rpa/item/${rpaTypeId}/${rpaId}/`;
        const message = `✅ <a href="${link}" target="_blank">Карточка поставки</a>`;
        return message;
    }
    private async getDealValuesFromOfferSmart(
        offerSmartItem: IBXItem,
        portalSmart: IPSmart,
        portalDeal: IPDeal,
        bitrix: BitrixService,
    ): Promise<Partial<IBXDeal>> {
        const dealValues = {} as Partial<IBXDeal>;

        for (const key in offerSmartItem) {
            const portalSmartField = portalSmart.bitrixfields.find(
                field => field?.bitrixCamelId === key,
            );

            if (portalSmartField) {
                if (portalSmartField.type !== 'file') {
                    const fieldCode = portalSmartField.code;
                    const dealField = portalDeal.bitrixfields.find(
                        field => field.code === fieldCode,
                    );
                    if (dealField) {
                        const rawValue: unknown = offerSmartItem[key];

                        const value = await this.prepareFieldValue(
                            rawValue,
                            bitrix,
                            fieldCode,
                        );
                        if (value !== undefined) {
                            // файловое поле в типах библиотеки не описано
                            dealValues[`UF_CRM_${dealField.bitrixId}`] =
                                value as IBXDeal[keyof IBXDeal];
                        }
                    }
                }
            }
        }

        return dealValues;
    }
    private async getDealFieldValuesFromRpa(
        rpa: IBxRpaItem,
        portalRpa: IRPA,
        portalDeal: IPDeal,
        bitrix: BitrixService,
        isFiles: boolean = false,
    ): Promise<Partial<IBXDeal>> {
        const rpaTypeId = portalRpa.entityTypeId;
        const dealValues = {} as Partial<IBXDeal>;

        for (const key in rpa) {
            const portalRpaField = portalRpa.bitrixfields.find(
                field =>
                    this.getRpaFieldBitrixId(rpaTypeId, field.bitrixId) === key,
            );

            if (portalRpaField) {
                if (!isFiles && portalRpaField.type === 'file') {
                    continue;
                }

                if (
                    (isFiles &&
                        (portalRpaField.type === 'file' ||
                            portalRpaField.code === 'current_invoice' ||
                            portalRpaField.code === 'current_suply')) ||
                    !isFiles
                ) {
                    const fieldCode = portalRpaField.code;
                    const dealField = portalDeal.bitrixfields.find(
                        field => field.code === fieldCode,
                    );

                    if (dealField) {
                        // dealValues[`UF_CRM_${dealField.bitrixId}`] = rpa[key]
                        const rawValue: unknown = rpa[key];

                        const value = await this.prepareFieldValue(
                            rawValue,
                            bitrix,
                            fieldCode,
                        );
                        if (value !== undefined) {
                            // файловое поле в типах библиотеки не описано
                            dealValues[`UF_CRM_${dealField.bitrixId}`] =
                                value as IBXDeal[keyof IBXDeal];
                        }
                    }
                }
            }
        }
        return dealValues;
    }
    /**
     * Приводит значение из RPA/смарта к тому, что принимает поле сделки:
     * комплекты схлопываются в строку, вложенные массивы разворачиваются,
     * файлы скачиваются в base64.
     */
    private async prepareFieldValue(
        rawValue: unknown,
        bitrix: BitrixService,
        fldCode: string,
    ): Promise<DealFieldValue> {
        if (fldCode === 'complect_name' && Array.isArray(rawValue)) {
            return rawValue
                .map(item => (isNamedItem(item) ? item.name : String(item)))
                .join(', ');
        }

        if (
            Array.isArray(rawValue) &&
            rawValue.every(item => Array.isArray(item))
        ) {
            return (rawValue as unknown[][]).flat() as DealFieldValue;
        }

        const fileUrl = getBitrixFileUrl(rawValue);
        if (fileUrl) {
            const fileData =
                await bitrix.file.downloadBitrixFileAndConvertToBase64(fileUrl);
            return { fileData };
        }

        return rawValue as DealFieldValue;
    }

    /**
     * Флаг RPA «Перезаключение?». null — поля на портале нет или оно пустое:
     * тогда сценарий определяется косвенно.
     */
    private getIsExtensionFromRpa(
        rpa: IBxRpaItem,
        portalModel: PortalModel,
    ): boolean | null {
        const rpaField = portalModel.getRpaFieldBitrixIdByCode(
            'supply',
            INIT_DEAL_RPA_FIELD.isExtension,
        );
        if (!rpaField) {
            return null;
        }
        const value: unknown = rpa[rpaField];
        if (value === undefined || value === null || value === '') {
            return null;
        }
        return value === true || value === 1 || value === 'Y' || value === '1';
    }

    private getCompanyIdFromRpa(
        rpa: IBxRpaItem,
        portalModel: PortalModel,
    ): number | null {
        const rpaField = portalModel.getRpaFieldBitrixIdByCode(
            'supply',
            INIT_DEAL_RPA_FIELD.company,
        );
        if (rpaField) {
            return Number(rpa[rpaField]);
        }
        return null;
    }

    private getDealIdFromRpa(
        rpa: IBxRpaItem,
        portalModel: PortalModel,
    ): number | null {
        const rpaField = portalModel.getRpaFieldBitrixIdByCode(
            'supply',
            INIT_DEAL_RPA_FIELD.baseDeal,
        );
        if (rpaField) {
            return Number(rpa[rpaField]);
        }
        return null;
    }

    private getResponsibleIdFromRpa(
        rpa: IBxRpaItem,
        portalModel: PortalModel,
    ): number | null {
        const rpaField = portalModel.getRpaFieldBitrixIdByCode(
            'supply',
            INIT_DEAL_RPA_FIELD.managerOs,
        );
        if (rpaField) {
            return Number(rpa[rpaField]);
        }
        return null;
    }

    private getRpaFieldBitrixId(
        rpaTypeId: number,
        fieldBitrixId: number | string,
    ): string {
        // Тот же контракт, что в PortalModel.getRpaFieldBitrixId: в pbx у части
        // порталов bitrixId уже с префиксом — второй раз клеить нельзя.
        if (String(fieldBitrixId).startsWith('UF_RPA_')) {
            return String(fieldBitrixId);
        }
        return `UF_RPA_${rpaTypeId}_${fieldBitrixId}`;
    }
}
