import { Injectable, Logger } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { PBXService } from '@lib/pbx';
import { BitrixService, IBxRpaItem } from '@lib/bitrix';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { InitDealProgressStore } from '../services/init-deal-progress.store';
import { InitDealRpaMarkers } from '../services/init-deal-rpa-markers';
import {
    buildInitDealJobDto,
    dispatchInitDealJob,
    InitDealRpaRef,
    initDealRpaLink,
    isInitDealJobPending,
} from '../lib/init-deal-job';
import {
    decideInitDealRescue,
    INIT_DEAL_RESCUE_BACKOFF_MINUTES,
    INIT_DEAL_RESCUE_MAX_ATTEMPTS,
    INIT_DEAL_RESCUE_REASON_TEXT,
    InitDealRescueSkip,
    InitDealRescueThresholds,
    isDryRunNotified,
    nextInitDealRescueMarker,
} from '../lib/init-deal-rescue.decision';

dayjs.extend(utc);
dayjs.extend(timezone);

/** Настройки прогона (из админки, на домен; приложение konstructor). */
export interface InitDealRescueOptions {
    /** Зависшие заявки только сообщаем, не перезапускаем. */
    dryRun: boolean;
    graceMinutes: number;
    lookbackHours: number;
    maxPerRun: number;
}

export type InitDealRescueSkipReason =
    | InitDealRescueSkip
    /** Заявка упала с ошибкой — остальные кандидаты от этого не страдают. */
    | 'item-failed';

type ItemOutcome = 'dispatched' | 'dry-run' | InitDealRescueSkipReason;

export interface InitDealRescueRunResult {
    /** Заявок «Поставка», изменённых в окне просмотра. */
    candidates: number;
    /** Перезапущено. */
    dispatched: number;
    /** Найдено в режиме холостого хода. */
    dryRun: number;
    /** Пропущено с разбивкой по причине — лог объясняет себя сам. */
    skipped: Partial<Record<InitDealRescueSkipReason, number>>;
    warnings: string[];
}

const RPA_CODE = 'supply';
/** Страниц `rpa.item.list` за прогон: заявок за трое суток — десятки. */
const PAGE_LIMIT = 10;
const HOUR_MS = 60 * 60 * 1000;

const emptyResult = (): InitDealRescueRunResult => ({
    candidates: 0,
    dispatched: 0,
    dryRun: 0,
    skipped: {},
    warnings: [],
});

interface RunContext {
    domain: string;
    options: InitDealRescueOptions;
    now: Date;
    thresholds: InitDealRescueThresholds;
    markers: InitDealRpaMarkers;
    /** Пояс портала — время в сообщениях людям. */
    timezone: string;
    result: InitDealRescueRunResult;
}

/**
 * Подстраховка создания сервисной сделки по закрытой заявке RPA «Поставка».
 *
 * Зачем: Битрикс не повторяет вебхук робота. Сервер лежал, джоба упала после
 * всех повторов — заявка закрыта, а сделки нет, и никто об этом не узнает.
 * Робот перед вебхуком ставит «Отправлена в очередь», джоба в конце —
 * «Сделка заведена»; крон перезапускает заявки, где первая отметка старше
 * паузы, а второй нет, — той же джобой и тем же use-case, что робот.
 *
 * Порядок проверок — от дешёвой к дорогой: отметки заявки крон читает
 * списком, журнал, метку попыток и очередь — только по кандидатам
 * ({@link decideInitDealRescue}). Одна упавшая заявка не мешает остальным.
 *
 * @Injectable, но Битрикс в поля не кладём — только PBXService (CLAUDE.md:
 * иначе race condition между порталами).
 */
@Injectable()
export class InitDealRescueService {
    private readonly logger = new Logger(InitDealRescueService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly dispatcher: QueueDispatcherService,
        private readonly store: InitDealProgressStore,
    ) {}

    async runForDomain(
        domain: string,
        options: InitDealRescueOptions,
        now: Date = new Date(),
    ): Promise<InitDealRescueRunResult> {
        const result = emptyResult();
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);

        const rpa = portal.getRpaByCode(RPA_CODE);
        if (!rpa) {
            result.warnings.push(
                'RPA «Поставка» на портале не установлена — подстраховке нечего читать',
            );
            return result;
        }
        const typeId = Number(rpa.bitrixId);
        // Ref для чтения имён полей: от заявки они не зависят.
        const markers = new InitDealRpaMarkers(bitrix, portal, {
            typeId,
            itemId: 0,
        });
        if (!markers.fields.queuedAt || !markers.fields.doneAt) {
            result.warnings.push(
                `на RPA «Поставка» нет полей ${markers.missing().join(', ')} — подстраховка слепа`,
            );
            return result;
        }

        const since = new Date(now.getTime() - options.lookbackHours * HOUR_MS);
        const items = await this.listUpdated(
            bitrix,
            typeId,
            dayjs(since)
                .tz(portal.getTimezone())
                .format('YYYY-MM-DDTHH:mm:ssZ'),
        );
        result.candidates = items.length;
        if (!items.length) return result;

        const ctx: RunContext = {
            domain,
            options,
            now,
            thresholds: {
                now,
                graceMinutes: options.graceMinutes,
                lookbackHours: options.lookbackHours,
                maxAttempts: INIT_DEAL_RESCUE_MAX_ATTEMPTS,
                backoffMinutes: INIT_DEAL_RESCUE_BACKOFF_MINUTES,
            },
            markers,
            timezone: portal.getTimezone(),
            result,
        };
        // Бюджет считает и холостой ход: лог «кого бы перезапустил» должен
        // показывать ровно то, что крон сделал бы по-настоящему.
        let budget = Math.max(1, options.maxPerRun);

        for (const item of items) {
            if (budget <= 0) {
                result.warnings.push(
                    `лимит ${options.maxPerRun} заявок за прогон исчерпан — остальные подождут следующего тика`,
                );
                break;
            }
            const ref: InitDealRpaRef = { typeId, itemId: Number(item.id) };
            const outcome = await this.processItem(ctx, ref, item).catch(
                (error: unknown): ItemOutcome => {
                    result.warnings.push(
                        `заявка ${ref.typeId}:${ref.itemId} не обработана: ${(error as Error).message}`,
                    );
                    return 'item-failed';
                },
            );
            if (outcome === 'dispatched') {
                result.dispatched += 1;
                budget -= 1;
            } else if (outcome === 'dry-run') {
                result.dryRun += 1;
                budget -= 1;
            } else {
                result.skipped[outcome] = (result.skipped[outcome] ?? 0) + 1;
            }
        }
        return result;
    }

    private async processItem(
        ctx: RunContext,
        ref: InitDealRpaRef,
        item: IBxRpaItem,
    ): Promise<ItemOutcome> {
        const state = ctx.markers.read(item);
        const cheap = decideInitDealRescue(
            {
                queuedAt: state.queuedAt,
                done: state.done === true,
                manual: false,
                awaitingQueue: false,
                marker: null,
            },
            ctx.thresholds,
        );
        if (cheap.action === 'skip') {
            if (cheap.reason === 'too-old') {
                this.logger.warn(
                    `[init-deal-rescue] ${ctx.domain}: ${initDealRpaLink(ctx.domain, ref)} — ${INIT_DEAL_RESCUE_REASON_TEXT['too-old']}`,
                );
            }
            return cheap.reason;
        }

        const queuedAt = state.queuedAt as Date;
        const progress = await this.store.loadProgress(ctx.domain, ref);
        const marker = await this.store.loadRescueMarker(ctx.domain, ref);
        const decision = decideInitDealRescue(
            {
                queuedAt,
                // без поля «Сделка заведена» крон бы сюда не дошёл, но журнал
                // знает о завершении и тогда, когда запись в заявку упала
                done: Boolean(progress?.doneAt),
                manual: Boolean(progress?.manual),
                awaitingQueue: await isInitDealJobPending(
                    this.dispatcher,
                    ctx.domain,
                    ref,
                ),
                marker,
            },
            ctx.thresholds,
        );
        if (decision.action === 'skip') {
            if (decision.reason === 'attempts-exhausted') {
                this.logger.warn(
                    `[init-deal-rescue] ${ctx.domain}: ${initDealRpaLink(ctx.domain, ref)} — ${INIT_DEAL_RESCUE_REASON_TEXT['attempts-exhausted']}`,
                );
            }
            return decision.reason;
        }

        const dealId = state.serviceDealId ?? progress?.dealId ?? null;
        const what = dealId
            ? `сделка ${dealId} создана, шаги не доделаны`
            : 'сделка не создана';
        const label =
            `заявка «Поставка» ${initDealRpaLink(ctx.domain, ref)}: отправлена в очередь ` +
            `${dayjs(queuedAt).tz(ctx.timezone).format('DD.MM.YYYY HH:mm')}, ${what}`;

        if (ctx.options.dryRun) {
            if (!isDryRunNotified(marker, queuedAt)) {
                this.logger.warn(
                    `[init-deal-rescue] ${ctx.domain}: [холостой ход] ${label} — крон перезапустил бы создание сделки`,
                    { telegram: true, domain: ctx.domain },
                );
                await this.store.saveRescueMarker(
                    ctx.domain,
                    ref,
                    nextInitDealRescueMarker(marker, queuedAt, ctx.now, true),
                );
            }
            return 'dry-run';
        }

        const dispatched = await dispatchInitDealJob(
            this.dispatcher,
            buildInitDealJobDto(ctx.domain, ref, progress?.flow ?? null),
        );
        if (dispatched.status === 'already-queued') return 'awaiting-queue';

        const next = nextInitDealRescueMarker(marker, queuedAt, ctx.now, false);
        await this.store.saveRescueMarker(ctx.domain, ref, next);
        const last =
            next.attempts >= INIT_DEAL_RESCUE_MAX_ATTEMPTS
                ? ' Последняя попытка подстраховки: не заведётся — заводите вручную.'
                : '';
        this.logger.warn(
            `[init-deal-rescue] ${ctx.domain}: ${label} — перезапущено, попытка ${next.attempts} из ${INIT_DEAL_RESCUE_MAX_ATTEMPTS}.${last}`,
            { telegram: true, domain: ctx.domain },
        );
        return 'dispatched';
    }

    /**
     * Заявки, изменённые в окне просмотра, свежие первыми. Фильтр — по
     * системному `updatedTime`: робот, ставя отметку, меняет заявку, так что
     * выборка точно её покрывает, и не зависит от того, умеет ли
     * `rpa.item.list` фильтровать пользовательские даты.
     */
    private async listUpdated(
        bitrix: BitrixService,
        typeId: number,
        since: string,
    ): Promise<IBxRpaItem[]> {
        const rows: IBxRpaItem[] = [];
        let start: number | undefined;
        for (let page = 0; page < PAGE_LIMIT; page++) {
            const response = await bitrix.rpaItem.list({
                typeId,
                filter: { '>=updatedTime': since },
                order: { id: 'DESC' },
                ...(start !== undefined ? { start } : {}),
            });
            const items = response?.result?.items ?? [];
            rows.push(...items);
            if (!items.length || !response?.next) break;
            start = Number(response.next);
        }
        return rows;
    }
}
