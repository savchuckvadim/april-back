import { Injectable } from '@nestjs/common';
import dayjs from 'dayjs';
import utc from 'dayjs/plugin/utc';
import timezone from 'dayjs/plugin/timezone';
import { AppCacheService } from '@lib/app-cache';
import { PBXService } from '@/modules/pbx/pbx.service';
import { IBxRpaStage } from '@/modules/bitrix';
import { PbxPresentationSmartService } from '@lib/portal-lib/pbx/pbx-presentation-smart';
import { PortalWorkingHoursService } from '@lib/portal-working-hours';
import {
    TMC_APPROVAL_CACHE_APP,
    TMC_APPROVAL_MARKER_TTL_SECONDS,
} from '../constants/tmc-approval-cache.const';
import {
    RPA_PRESENTATION_APPROVED_STAGE_CODE,
    RPA_PRESENTATION_CODE,
    RPA_PRESENTATION_REJECTED_STAGE_CODE,
} from '../lib/rpa-presentation-fields.const';
import { mapTmcRequestRow, TmcRequestRow } from '../lib/tmc-waiting-request';
import { TmcLaggingDealService } from './tmc-lagging-deal.service';
import { TmcRejectedRequestHandler } from './tmc-rejected-request.handler';
import { TmcWaitingRequestReminder } from './tmc-waiting-request.reminder';
import {
    TmcRequestWatchOptions,
    TmcWatchMarks,
    TmcWatchRun,
} from './tmc-watch.types';

dayjs.extend(utc);
dayjs.extend(timezone);

export interface TmcRequestWatchResult {
    rejected: number;
    reminded: number;
    caughtUp: number;
    warnings: string[];
}

/** Ждущие дольше — заброшены: о них напоминать поздно. */
const WAITING_LOOKBACK_HOURS = 14 * 24;
const PAGE_LIMIT = 10;

/**
 * Присмотр за заявками ТМЦ: отклонённые, ждущие и сделки, отставшие от
 * презентации. Согласованные заявки догоняет `TmcApprovalRescueService`.
 *
 * Падение одной части или одной заявки остальным не мешает. Битрикс в поля
 * не кладём — только PBXService (правило CLAUDE.md).
 */
@Injectable()
export class TmcRequestWatchService {
    constructor(
        private readonly pbx: PBXService,
        private readonly workingHours: PortalWorkingHoursService,
        private readonly presentationSmart: PbxPresentationSmartService,
        private readonly appCache: AppCacheService,
    ) {}

    async runForDomain(
        domain: string,
        options: TmcRequestWatchOptions,
        now: Date = new Date(),
    ): Promise<TmcRequestWatchResult> {
        const { bitrix, PortalModel: portal } = await this.pbx.init(domain);
        const { hours } = await this.workingHours.resolve(domain);
        const run: TmcWatchRun = {
            domain,
            bitrix,
            portal,
            hours,
            tz: portal.getTimezone(),
            now,
            options,
            warnings: [],
        };
        const result: TmcRequestWatchResult = {
            rejected: 0,
            reminded: 0,
            caughtUp: 0,
            warnings: run.warnings,
        };
        await this.guard(run, 'заявки РПА', () =>
            this.watchRequests(run, result),
        );
        await this.guard(run, 'сделки ТМЦ', async () => {
            result.caughtUp = await new TmcLaggingDealService(run).catchUp();
        });
        return result;
    }

    private async watchRequests(
        run: TmcWatchRun,
        result: TmcRequestWatchResult,
    ): Promise<void> {
        const rpa = run.portal.getRpaByCode(RPA_PRESENTATION_CODE);
        if (!rpa) return;
        const typeId = Number(rpa.bitrixId);
        const response = (await run.bitrix.rpaStage.listForType(typeId)) as {
            result?: { stages?: IBxRpaStage[] };
        } | null;
        const marks = this.marksOf(run.domain);
        const rejected = new TmcRejectedRequestHandler(
            run,
            marks,
            this.presentationSmart,
        );
        const reminder = new TmcWaitingRequestReminder(run, marks);

        for (const stage of response?.result?.stages ?? []) {
            const code = String(stage.code);
            if (code === RPA_PRESENTATION_APPROVED_STAGE_CODE) continue;
            const isRejected = code === RPA_PRESENTATION_REJECTED_STAGE_CODE;
            const requests = await this.listStage(
                run,
                typeId,
                Number(stage.id),
                isRejected ? run.options.lookbackHours : WAITING_LOOKBACK_HOURS,
            );
            for (const request of requests) {
                const key = isRejected ? 'rejected' : 'reminded';
                if (result[key] >= run.options.maxPerRun) break;
                await this.guard(
                    run,
                    `заявка РПА ${request.rpaItemId}`,
                    async () => {
                        const done = isRejected
                            ? await rejected.handle(request)
                            : await reminder.handle(request, code);
                        if (done) result[key] += 1;
                    },
                );
            }
        }
    }

    private async listStage(
        run: TmcWatchRun,
        typeId: number,
        stageId: number,
        lookbackHours: number,
    ): Promise<TmcRequestRow[]> {
        const since = dayjs(run.now)
            .subtract(lookbackHours, 'hour')
            .tz(run.tz)
            .format('YYYY-MM-DDTHH:mm:ssZ');
        const rows: TmcRequestRow[] = [];
        let start: number | undefined;
        for (let page = 0; page < PAGE_LIMIT; page++) {
            const response = await run.bitrix.rpaItem.list({
                typeId,
                filter: { stageId, '>=movedTime': since },
                order: { movedTime: 'DESC' },
                ...(start !== undefined ? { start } : {}),
            });
            const items = response?.result?.items ?? [];
            rows.push(
                ...items.map(item =>
                    mapTmcRequestRow(
                        item,
                        code =>
                            run.portal.getRpaFieldBitrixIdByCode(
                                RPA_PRESENTATION_CODE,
                                code,
                            ),
                        run.tz,
                    ),
                ),
            );
            if (!items.length || !response?.next) break;
            start = Number(response.next);
        }
        return rows;
    }

    private async guard(
        run: TmcWatchRun,
        what: string,
        action: () => Promise<void>,
    ): Promise<void> {
        try {
            await action();
        } catch (error) {
            run.warnings.push(
                `${what}: не обработано (${(error as Error).message})`,
            );
        }
    }

    private marksOf(domain: string): TmcWatchMarks {
        const refOf = (key: string) => ({
            app: TMC_APPROVAL_CACHE_APP,
            domain,
            key,
        });
        return {
            has: async key => Boolean(await this.appCache.get(refOf(key))),
            put: async key => {
                await this.appCache.set({
                    ...refOf(key),
                    group: 'watch',
                    data: { at: new Date().toISOString() },
                    ttlSeconds: TMC_APPROVAL_MARKER_TTL_SECONDS,
                });
            },
        };
    }
}
