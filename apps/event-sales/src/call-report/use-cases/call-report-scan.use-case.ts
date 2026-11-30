import { Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PBXService } from '@lib/pbx/pbx.service';
import {
    buildDedupKey,
    CallAnalysisBitrixService,
    PortalStubGuard,
    TranscriptionStoreService,
} from '@lib/call-lib';
import { addToDurationBreakdown } from '@lib/call-lib/call-report/call-catch-up';
import { isCardEntityType } from '@lib/call-lib';
import { QueueDispatcherService } from '@lib/queue/dispatch/queue-dispatcher.service';
import { QueueNames } from '@lib/queue/constants/queue-names.enum';
import { JobNames } from '@lib/queue/constants/job-names.enum';
import { registryMinDurationSec } from '@lib/sales-ai-analytics';
import { BxDepartmentService } from 'libs/bx-department/services/bx-department.service';
import {
    buildRequestUserIds,
    resolveSalesUserIds,
} from '../scan/call-scan-staff.util';
import { VoximplantCallsService } from '../services/voximplant-calls.service';
import {
    CallScanOwnerResolver,
    createClientCardDealFinder,
    type CallScanOwner,
} from '../scan/call-scan-owner.resolver';
import type { CallScanOutcomes } from '../scan/call-scan-outcome';
import { CallReconciliationService } from '../services/call-reconciliation.service';
import { CallSilenceAlertService } from '../scan/call-silence-alert.service';
import { entityColumnsOf } from './call-entity.util';
import {
    countOwnerSkip,
    formatScanSummary,
    newScanResult,
} from '../scan/call-scan-result.util';
import {
    callScanSettingsOf,
    type CallScanSettings,
} from '../scan/call-scan-settings.util';
import { CallScanSettingsService } from '../scan/call-scan-settings.service';
import { isTooFreshCall } from '../scan/call-scan-settle.util';
import { transcribeJobOptions } from '../scan/call-transcribe-job.util';
import type {
    CallReportScanOptions,
    CallReportScanResult,
} from '../scan/call-scan.types';
import { CallReportJobPayload } from './call-report-pipeline.use-case';

export type { CallReportScanOptions, CallReportScanResult };

/** app-метка строк конвейера (совпадает с pipeline use-case). */
const APP_NAME = 'call-report';

const MS_IN_HOUR = 60 * 60 * 1000;

/**
 * Скан домена: свежие длинные звонки из voximplant.statistic.get →
 * дедуп по transcriptions.dedup_key → постановка задач в очередь CALL_REPORT.
 *
 * Приоритет бизнеса — длинные звонки (презентации): порог длительности
 * отсекает мелочь и защищает бюджет Yandex/Vibecode. Берутся звонки, чья
 * активность принадлежит СДЕЛКЕ или ЛИДУ; звонок из карточки контакта или
 * компании — только при включённой вендорной настройке
 * CALL_SCAN_CLIENT_CARD_MODE и открытой сделке звонившего (CallScanOwnerResolver).
 * Звонок, закончившийся менее CALL_SCAN_SETTLE_MINUTES назад, ждёт следующего
 * обхода: портал ещё не обработал запись.
 */
@Injectable()
export class CallReportScanUseCase {
    private readonly logger = new Logger(CallReportScanUseCase.name);

    constructor(
        private readonly pbxService: PBXService,
        private readonly transcriptionStore: TranscriptionStoreService,
        private readonly queueDispatcher: QueueDispatcherService,
        private readonly configService: ConfigService,
        private readonly bxDepartmentService: BxDepartmentService,
        @Optional() private readonly scanSettings?: CallScanSettingsService,
        @Optional() private readonly stubGuard?: PortalStubGuard,
        @Optional() private readonly reconciler?: CallReconciliationService,
        @Optional() private readonly silence?: CallSilenceAlertService,
    ) {}

    async execute(
        domain: string,
        options?: CallReportScanOptions,
    ): Promise<CallReportScanResult> {
        // Дефолты кода: штатный вызов идёт из планировщика с настройками
        // портала (админка); env-слоя нет. Порог без опции — дефолт реестра
        // AI-аналитики, а не литерал: источник у всех контуров один (А.1).
        const minDurationSec =
            options?.minDurationSec ?? registryMinDurationSec();
        const windowHours = options?.windowHours ?? 25;
        const maxPerRun = options?.maxPerRun ?? 10;
        const dryRun = options?.dryRun === true;
        const sinceIso =
            options?.sinceIso ??
            new Date(Date.now() - windowHours * MS_IN_HOUR).toISOString();

        const { bitrix, PortalModel } = await this.pbxService.init(domain);
        const voximplant = new VoximplantCallsService(bitrix);
        const bx = new CallAnalysisBitrixService(bitrix);
        const settings: CallScanSettings =
            (await this.scanSettings?.read()) ?? callScanSettingsOf({});
        const owners = new CallScanOwnerResolver(
            domain,
            createClientCardDealFinder({
                domain,
                mode: settings.clientCardMode,
                bitrix,
                portal: PortalModel,
            }),
        );

        // Состав фильтра по сотрудникам считается ДО выборки: он уходит в
        // ЗАПРОС Битрикса. Иначе потолок строк применяется ко всему порталу
        // и звонки нужных людей вытесняются чужими (прод-урок 23.08.2026).
        const salesUserIds = await resolveSalesUserIds(
            this.bxDepartmentService,
            this.logger,
            domain,
            options?.salesOnly,
        );
        const demoIds = options?.allowedUserIds?.length
            ? new Set(options.allowedUserIds)
            : null;
        const requestUserIds = buildRequestUserIds(salesUserIds, demoIds);

        const {
            rows,
            truncated,
            total: totalByFilter,
        } = await voximplant.findRecentCalls({
            sinceIso,
            untilIso: options?.untilIso,
            minDurationSec,
            userIds: requestUserIds,
            maxRows: options?.maxRows,
        });

        const result = newScanResult(domain, rows.length, {
            truncated,
            totalByFilter,
        });
        const salesRows = salesUserIds
            ? rows.filter(row => {
                  const isSales = salesUserIds.has(Number(row.PORTAL_USER_ID));
                  if (!isSales) result.skippedNotSales++;
                  return isSales;
              })
            : rows;

        // Страховка в памяти: если портал проигнорировал фильтр в запросе
        // (или он не задан), отсев всё равно произойдёт здесь.
        const demoRows = demoIds
            ? salesRows.filter(row => {
                  const allowed = demoIds.has(Number(row.PORTAL_USER_ID));
                  if (!allowed) {
                      result.skippedNotDemo = (result.skippedNotDemo ?? 0) + 1;
                  }
                  return allowed;
              })
            : salesRows;
        if (demoIds) {
            this.logger.log(
                `Демо-режим ${domain}: сотрудники [${options?.allowedUserIds?.join(', ')}]`,
            );
        }

        // Тревога «звонков нет»: по тем же звонкам, без новых запросов. Подсчёт и
        // догон за период (окно по датам) — не обход, там тревоги нет.
        if (!dryRun && !options?.sinceIso) {
            await this.silence?.check({
                domain,
                rows: demoRows,
                windowStartIso: sinceIso,
                hours: settings.silenceAlertHours,
                truncated: result.truncated === true,
            });
        }

        const candidates = demoRows.filter(row => row.CRM_ACTIVITY_ID);
        const dedupKeys = candidates.map(row =>
            buildDedupKey(domain, String(row.CRM_ACTIVITY_ID)),
        );
        const busy =
            await this.transcriptionStore.filterBusyDedupKeys(dedupKeys);
        // Заглушки портала набрали лимит — звонок занят до конца окна стража.
        const stubbed =
            (await this.stubGuard?.exhaustedKeys(dedupKeys)) ??
            new Set<string>();
        for (const key of stubbed) busy.add(key);
        const now = new Date();
        // Решения по звонкам — для сверки с телефонией (только режим подсчёта).
        const outcomes: CallScanOutcomes = new Map();

        for (const row of candidates) {
            if (result.enqueued >= maxPerRun) break;

            const activityId = Number(row.CRM_ACTIVITY_ID);
            const dedupKey = buildDedupKey(domain, activityId);
            if (busy.has(dedupKey)) {
                result.alreadyProcessed++;
                outcomes.set(row.CALL_ID, { kind: 'busy' });
                continue;
            }
            // Выдержка после конца звонка: запросов к Битриксу для такого
            // звонка нет, его возьмёт следующий обход.
            if (isTooFreshCall(row, settings.settleMinutes, now)) {
                result.skippedTooFresh++;
                outcomes.set(row.CALL_ID, { kind: 'tooFresh' });
                continue;
            }

            const activity = await bx.getActivityById(activityId);
            if (!activity) {
                this.logger.warn(
                    `Активность ${activityId} не найдена (${domain}) — пропуск`,
                );
                outcomes.set(row.CALL_ID, { kind: 'activityMissing' });
                continue;
            }
            // Активные продажи: звонки идут и по сделкам, и по ЛИДАМ (до
            // конвертации) — берём оба типа владельца. Настройка «все звонки
            // сотрудников» включена — берём и звонки из контакта, компании,
            // смарт-процесса: сделка ищется для контекста, нет — разбор без неё.
            const callerUserId = Number(row.PORTAL_USER_ID);
            const owner = await owners.resolve(
                activity,
                activityId,
                callerUserId,
            );
            if (owner.kind === 'skip') {
                countOwnerSkip(result, owner.reason);
                outcomes.set(row.CALL_ID, {
                    kind: 'skipped',
                    reason: owner.reason,
                    ownerKind: owner.ownerKind,
                });
                continue;
            }
            if (!activity.FILES?.length) {
                result.skippedNoAudio++;
                outcomes.set(row.CALL_ID, {
                    kind: 'skipped',
                    reason: 'noAudio',
                    ownerKind: owner.ownerKind,
                });
                continue;
            }

            const payload: CallReportJobPayload = {
                domain,
                activityId,
                dealId: owner.ownerId,
                entityType: owner.entityType,
                callId: row.CALL_ID,
                callStartedAtIso: row.CALL_START_DATE,
                durationSec: row.CALL_DURATION
                    ? Number(row.CALL_DURATION)
                    : undefined,
                // Кто звонил (из телефонии) — по нему же работал фильтр
                // сотрудников, поэтому и в отчётах должен стоять он.
                callerUserId:
                    Number.isFinite(callerUserId) && callerUserId > 0
                        ? callerUserId
                        : undefined,
                createSmartItem: options?.createSmartItem,
                ignoreDurationGate: options?.ignoreDurationGate,
                // Без карточки и таймлайна: просил догон, а звонок без сделки
                // и лида карточки не получает никогда.
                ...(options?.skipCard || !isCardEntityType(owner.entityType)
                    ? { skipCard: true }
                    : {}),
                ...(options?.skipAlerts ? { skipAlerts: true } : {}),
            };

            // Подсчёт: звонок прошёл все правила отбора — берём в счёт,
            // ничего не бронируем и не ставим.
            if (dryRun) {
                this.countTaken(result, owner, payload);
                outcomes.set(row.CALL_ID, {
                    kind: 'taken',
                    ownerKind: owner.ownerKind,
                });
                continue;
            }

            // БРОНЬ ДО ПОСТАНОВКИ: строка 'queued' делает звонок видимым
            // дедупу сразу. Без неё джоб, ждущий в очереди, невидим, и
            // следующий скан жёг слот прохода на no-op (Bull молча
            // игнорирует дубль jobId).
            const claimed = await this.transcriptionStore.claimQueued({
                dedupKey,
                domain,
                activityId: String(activityId),
                callId: row.CALL_ID,
                callStartedAt: row.CALL_START_DATE
                    ? new Date(row.CALL_START_DATE)
                    : undefined,
                ...entityColumnsOf(payload),
                durationSec: payload.durationSec,
                userId:
                    payload.callerUserId !== undefined
                        ? String(payload.callerUserId)
                        : undefined,
                app: APP_NAME,
            });
            if (!claimed) {
                // Звонок забрал параллельный скан (или он уже обработан).
                result.alreadyProcessed++;
                continue;
            }

            // Стадия 1 конвейера; стадию ANALYZE поставит процессор
            // TRANSCRIBE после сохранения транскрипта.
            try {
                await this.queueDispatcher.dispatch(
                    QueueNames.CALL_REPORT,
                    JobNames.CALL_REPORT_TRANSCRIBE,
                    payload,
                    dedupKey,
                    // Срок и повторы задания — общие со всеми постановщиками TRANSCRIBE.
                    transcribeJobOptions(this.configService),
                );
            } catch (error) {
                // Бронь без джоба — тупик: снимаем сразу, чтобы звонок
                // подобрал следующий проход, а не реанимация через час.
                await this.transcriptionStore
                    .releaseQueued(dedupKey)
                    .catch(() => undefined);
                this.logger.warn(
                    `Звонок ${activityId} не поставлен в очередь (${domain}): ${(error as Error).message} — бронь снята`,
                );
                continue;
            }
            result.enqueued++;
            this.countTaken(result, owner, payload);
        }
        if (dryRun) {
            result.reconciliation = await this.reconcile(
                domain,
                demoRows,
                outcomes,
            );
        }

        // Сколько кандидатов не влезло в лимит прохода: они подберутся
        // следующим сканом, но только пока остаются внутри окна.
        const notEnqueued = Math.max(
            0,
            candidates.length - result.enqueued - result.alreadyProcessed,
        );
        this.logger.log(formatScanSummary(result, notEnqueued, dryRun));
        if (result.truncated) {
            this.logger.error(
                `Скан ${domain}: выборка телефонии НЕПОЛНАЯ — часть звонков не увидена ` +
                    `(см. предыдущую ошибку VoximplantCallsService)`,
                { telegram: true, domain },
            );
        }
        return result;
    }

    /** Звонок взят (или будет взят): счётчики «взято», «не из сделки и лида», «со сделкой», раскладка по длительности. */
    private countTaken(
        result: CallReportScanResult,
        owner: Extract<CallScanOwner, { kind: 'owner' }>,
        payload: CallReportJobPayload,
    ): void {
        result.willTake++;
        if (owner.viaClientCard) result.takenByClientCard++;
        if (owner.resolvedDeal) result.resolvedDeal++;
        addToDurationBreakdown(result.willTakeByDuration, payload.durationSec);
    }

    /** Сверка с телефонией; сбой чтения нашей базы подсчёт не роняет. */
    private async reconcile(
        domain: string,
        rows: Parameters<CallReconciliationService['build']>[1],
        outcomes: CallScanOutcomes,
    ): Promise<CallReportScanResult['reconciliation']> {
        try {
            return await this.reconciler?.build(domain, rows, outcomes);
        } catch (error) {
            this.logger.warn(
                `Сверка с телефонией ${domain} не собрана: ${(error as Error).message}`,
            );
            return undefined;
        }
    }
}
