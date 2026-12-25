import { Body, Controller, HttpCode, Post } from '@nestjs/common';
import { ApiBody, ApiOkResponse, ApiOperation, ApiTags } from '@nestjs/swagger';
import { JobNames } from '@/modules/queue/constants/job-names.enum';
import type { IsoDate } from '../../shared/lib/month-segments.util';
import {
    buildReportUsersKey,
    ReportJobScheduler,
    ReportResultCacheService,
    ReportWaitersNotifier,
} from '../../report';
import { DigestPartitionCacheService } from '../cache/digest-partition-cache.service';
import {
    buildDigestJobId,
    buildDigestPresentationsKey,
    buildDigestRequestKey,
    buildDigestResultKey,
} from '../cache/digest-cache-key.util';
import {
    KPI_DIGEST_CACHE_APP,
    KPI_DIGEST_JOB_OPTIONS,
    KPI_DIGEST_WS_EVENTS,
} from '../constants/digest.const';
import {
    KpiDigestCacheResetRequestDto,
    KpiDigestCacheResetResponseDto,
    KpiDigestRequestDto,
} from '../dto/digest-request.dto';
import {
    KpiDigestReportDto,
    KpiDigestResponseDto,
} from '../dto/digest-response.dto';
import { KPI_DIGEST_PARTIAL_STATUS } from '../constants/digest-progressive.const';
import {
    KPI_DIGEST_PRESENTATIONS_MODE,
    type KpiDigestPresentationsMode,
} from '../constants/digest-presentations-mode.const';
import type { KpiDigestJob } from '../dto/digest.job.dto';
import { digestDateOr400 } from '../lib/digest-date-request.util';
import {
    digestDeferredAsPending,
    isDigestPresentationsBuiltSince,
    isDigestPresentationsDeferred,
    servesDigestPresentationsMode,
} from '../lib/digest-presentations-mode.util';
import type { DigestPresentationsPartition } from '../types/digest-presentations.type';

/**
 * Дневной дайджест ОП — только режим очереди («кэш-синхронно + очередь при
 * промахе», ai/rules/heavy-endpoint-queue.md): контроллер читает конверт из
 * кэша и ставит Bull-job; compute только в KpiDigestQueueProcessor.
 * Запрос, не получивший итог, записывает свой сокет в набор ждущих ключа
 * (`ReportWaitersNotifier`, как у отчёта): промежуточные ответы и итог
 * задачи получают все вкладки, а не только первая.
 */
@ApiTags('Sales Report')
@Controller('kpi-report/digest')
export class KpiDigestController {
    constructor(
        private readonly jobs: ReportJobScheduler,
        private readonly resultCache: ReportResultCacheService,
        private readonly partitionCache: DigestPartitionCacheService,
        private readonly waiters: ReportWaitersNotifier,
    ) {}

    @Post('get')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Дневной дайджест отдела продаж',
        description:
            'Срез дня по сотрудникам из событий списка sales_kpi: что было ' +
            'запланировано на начало дня, что проведено результативно / не ' +
            'состоялось / перенесено / просрочено (с разбивкой по типам, ' +
            'звонки по подтипам), что запланировано на будущее, продажи и ' +
            'отказы, документы, фактические звонки и эфир по часам, записи с ' +
            'комментариями, сводка по всему порталу. Мгновенный ответ ' +
            '{status: ready|partial|queued|error}; готовый дайджест приходит ' +
            `WS-событием ${KPI_DIGEST_WS_EVENTS.DONE} на socketId (всем ` +
            'сокетам, ждущим тот же дайджест) либо ' +
            'поллингом (повторный POST до status ready). С progressive: ' +
            'после основы (записи и план дня, звонки) и после задач — ' +
            `промежуточный ответ (status partial, WS ${KPI_DIGEST_WS_EVENTS.PARTIAL}; ` +
            'что ещё считается — data.sections), итог — как без флага; без ' +
            'флага промежуточный конверт отдаётся как queued. С ' +
            'presentations: onDemand презентации и продажи берутся только ' +
            'готовыми из кэша (иначе data.sections.presentations = deferred); ' +
            'такой итог запросу с now готовым не отдаётся — ставится расчёт ' +
            'презентаций (с progressive — status partial), а запросу onDemand ' +
            '— тоже нет, если презентации дня собраны позже него (расчёт, ' +
            'они — из кэша). Исключение — WS: запрос с now, пришедший, пока ' +
            'ждёт или идёт задача onDemand той же выборки, схлопывается в неё ' +
            '(режим не входит в ключ задачи), и событие done может принести ' +
            'итог с deferred — тогда повторить запрос с now. Партиции дня ' +
            'кэшируются: закрытый день — 30 дней, сегодня — 120 с (при ' +
            'фоновом обновлении — до конца дня).',
    })
    @ApiBody({ type: KpiDigestRequestDto })
    @ApiOkResponse({
        type: KpiDigestResponseDto,
        description: 'Конверт {status, data?, requestKey, message?}.',
    })
    async getDigest(
        @Body() dto: KpiDigestRequestDto,
    ): Promise<KpiDigestResponseDto> {
        const date = digestDateOr400(dto.filters.date);
        const usersKey = buildReportUsersKey(
            dto.filters.departament.map(user => user.ID),
        );
        const resultKey = buildDigestResultKey(date, usersKey);
        const requestKey = buildDigestRequestKey(date, usersKey);

        const forceRefresh = dto.forceRefresh === true;
        const progressive = dto.progressive === true;
        const presentations =
            dto.presentations ?? KPI_DIGEST_PRESENTATIONS_MODE.now;
        let partial: KpiDigestReportDto | null = null;
        if (forceRefresh) {
            // Повторный POST поллинга идёт уже без флага — без удаления он
            // выдал бы прежний конверт за свежий (как у отчёта).
            await this.resultCache.drop(
                KPI_DIGEST_CACHE_APP,
                dto.domain,
                resultKey,
            );
        } else {
            const envelope =
                await this.resultCache.getEnvelope<KpiDigestReportDto>(
                    KPI_DIGEST_CACHE_APP,
                    dto.domain,
                    resultKey,
                );
            if (envelope?.status === 'ready') {
                if (
                    await this.servesReady(
                        dto.domain,
                        date,
                        envelope.data,
                        presentations,
                    )
                ) {
                    return { status: 'ready', data: envelope.data, requestKey };
                }
                // Итог без презентаций запросу `now` — не полный, запросу
                // `onDemand` — устарел (они уже собраны): ставим расчёт
                // (основа, задачи и готовые презентации — из кэша частей).
                partial = digestDeferredAsPending(envelope.data);
            }
            if (envelope?.status === 'error') {
                return {
                    status: 'error',
                    message: envelope.message,
                    requestKey,
                };
            }
            // Промежуточный — не итог: расчёт ставится (идущую задачу Bull
            // не удвоит, повисший конверт после выкладки досчитается).
            if (envelope?.status === KPI_DIGEST_PARTIAL_STATUS) {
                partial = envelope.data;
            }
        }

        const jobData: KpiDigestJob = {
            domain: dto.domain,
            filters: { ...dto.filters, date },
            socketId: dto.socketId,
            requestKey,
            resultKey,
            forceRefresh,
            autoRefresh: dto.autoRefresh === true,
            progressive,
            presentations,
        };
        await this.waiters.register(
            { app: KPI_DIGEST_CACHE_APP, domain: dto.domain, resultKey },
            dto.socketId,
        );
        // «Пересчитать» — как у отчёта (ReportJobScheduler): ждущая обычная
        // задача удаляется, идущая обычная — отметка «идёт пересчёт» и своя
        // задача `:force`; обычная, пока идёт пересчёт, не ставится.
        await this.jobs.schedule({
            name: JobNames.SALES_DIGEST_GENERATE,
            app: KPI_DIGEST_CACHE_APP,
            domain: dto.domain,
            resultKey,
            jobId: buildDigestJobId(dto.domain, date, usersKey),
            data: jobData,
            forceRefresh,
            recountGuard: true,
            options: KPI_DIGEST_JOB_OPTIONS,
        });
        // Без `progressive` (старый фронт) промежуточный — «ещё считается».
        if (partial && progressive) {
            return {
                status: KPI_DIGEST_PARTIAL_STATUS,
                data: partial,
                requestKey,
            };
        }
        return { status: 'queued', requestKey };
    }

    /**
     * Отдать ли готовый итог как есть: `now` — только с презентациями;
     * `onDemand` — любой, кроме итога без них (`deferred`), если часть C
     * дня собрана позже него (`isDigestPresentationsBuiltSince`): тогда —
     * расчёт, она берётся из кэша. Сбой чтения кэша — итог как есть.
     */
    private async servesReady(
        domain: string,
        date: IsoDate,
        report: KpiDigestReportDto,
        mode: KpiDigestPresentationsMode,
    ): Promise<boolean> {
        if (!servesDigestPresentationsMode(report, mode)) return false;
        if (
            mode !== KPI_DIGEST_PRESENTATIONS_MODE.onDemand ||
            !isDigestPresentationsDeferred(report)
        ) {
            return true;
        }
        try {
            const partition = await this.partitionCache.get<
                Pick<DigestPresentationsPartition, 'builtAt'>
            >(domain, buildDigestPresentationsKey(date));
            return !isDigestPresentationsBuiltSince(report, partition);
        } catch {
            return true;
        }
    }

    @Post('cache/reset')
    @HttpCode(200)
    @ApiOperation({
        summary: 'Сброс кэша дневного дайджеста',
        description:
            'Удаляет партиции дайджеста домена (события, план на день, ' +
            'звонки, задачи дня, конверты результатов): все дни либо только ' +
            'указанный день. История задач от дня не зависит и сбрасывается ' +
            'только вместе со всем кэшем домена.',
    })
    @ApiBody({ type: KpiDigestCacheResetRequestDto })
    @ApiOkResponse({ type: KpiDigestCacheResetResponseDto })
    async resetCache(
        @Body() dto: KpiDigestCacheResetRequestDto,
    ): Promise<KpiDigestCacheResetResponseDto> {
        const date = dto.date ? digestDateOr400(dto.date) : undefined;
        return this.partitionCache.reset(dto.domain, date);
    }
}
