import { Injectable, Logger } from '@nestjs/common';
import {
    a1RowSpan,
    GoogleSheetsClient,
    type GoogleSpreadsheetSession,
} from '@lib/google-sheets';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    KpiSheetError,
    kpiSheetErrorCodeOf,
    kpiSheetErrorText,
} from '../constants/kpi-sheet-messages.const';
import { settingsNotes } from '../lib/kpi-sheet-views.util';
import type { KpiSheetCheckResult } from '../types/kpi-sheet-admin.type';
import { KpiSheetSettingsReader } from './kpi-sheet-settings.reader';
import { KpiSheetTabService } from './kpi-sheet-tab.service';

/** Что узнала проверка до сбоя (или целиком). */
interface CheckProgress {
    fileTitle: string | null;
    tabExisted: boolean;
    tabCreated: boolean;
    probeWritten: boolean;
}

/**
 * «Проверить доступ» из админки — синхронно и только Google (Битрикс и
 * хранилище не трогаются): файл открывается (название), наш лист есть
 * (нет — создаётся с шапкой), ПРОБНАЯ запись в служебную ячейку нашего
 * листа (A1:A2 — подпись и код колонки ключей, то же значение) — права
 * «Читатель» вместо «Редактор» ловятся сразу, а не ночью. Ответ —
 * через прокси ли и за сколько; ошибки — русскими текстами по коду.
 */
@Injectable()
export class KpiSheetCheckService {
    private readonly logger = new Logger(KpiSheetCheckService.name);

    constructor(
        private readonly settings: KpiSheetSettingsReader,
        private readonly portals: KpiDayStorePortalResolver,
        private readonly client: GoogleSheetsClient,
        private readonly tabs: KpiSheetTabService,
    ) {}

    async check(domain: string): Promise<KpiSheetCheckResult> {
        await this.portals.requirePortalId(domain);
        const settings = await this.settings.forDomain(domain);
        const notes = settingsNotes(
            settings,
            await this.settings.dependencies(domain),
        );
        const account = await this.client.serviceAccount();
        const base = {
            domain,
            spreadsheetId: settings.spreadsheetId,
            tabName: settings.tabName,
            serviceAccountEmail: account.clientEmail,
            viaProxy: this.client.viaProxy(),
            notes,
        };
        const progress: CheckProgress = {
            fileTitle: null,
            tabExisted: false,
            tabCreated: false,
            probeWritten: false,
        };
        if (!settings.spreadsheetId) {
            return {
                ...base,
                ...progress,
                ok: false,
                errorCode: KPI_SHEET_ERROR.notConfigured,
                message: kpiSheetErrorText(
                    KPI_SHEET_ERROR.notConfigured,
                    account.clientEmail,
                ),
                ms: 0,
                requests: 0,
            };
        }
        const session = this.client.open(settings.spreadsheetId);
        const started = Date.now();
        try {
            await this.probe(session, settings.tabName, progress);
            return {
                ...base,
                ...progress,
                ok: true,
                errorCode: null,
                message: progress.tabCreated
                    ? `Доступ есть: лист «${settings.tabName}» создан, пробная запись прошла.`
                    : 'Доступ есть: наш лист на месте, пробная запись прошла.',
                viaProxy: base.viaProxy || session.stats.viaProxy,
                ms: Date.now() - started,
                requests: session.stats.requests,
            };
        } catch (error) {
            const code = kpiSheetErrorCodeOf(error);
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${domain}: проверка доступа не прошла (${code}) — ${(error as Error).message}`,
            );
            return {
                ...base,
                ...progress,
                ok: false,
                errorCode: code,
                message: kpiSheetErrorText(code, account.clientEmail),
                viaProxy: base.viaProxy || session.stats.viaProxy,
                ms: Date.now() - started,
                requests: session.stats.requests,
            };
        }
    }

    /** Файл → наш лист (создать) → пробная запись; шаги — в progress. */
    private async probe(
        session: GoogleSpreadsheetSession,
        tabName: string,
        progress: CheckProgress,
    ): Promise<void> {
        const found = await this.tabs.find(session, tabName);
        progress.fileTitle = found.fileTitle;
        progress.tabExisted = found.tab !== null;
        const key = KPI_SHEET_FIXED_COLUMN.key;
        if (found.tab) {
            // Лист был: в A2 должен стоять код ключа (или пусто) — иначе
            // колонки сдвинуты, и пробная запись испортила бы шапку.
            const [codes] = await session.batchGetValues([
                a1RowSpan(found.tab.title, KPI_SHEET_ROWS.codes, 0, 0),
            ]);
            const current = String(codes?.values?.[0]?.[0] ?? '').trim();
            if (current && current !== key.code) {
                throw new KpiSheetError(
                    KPI_SHEET_ERROR.layoutBroken,
                    `в A${KPI_SHEET_ROWS.codes} листа «${found.tab.title}» не код ключа строки`,
                );
            }
        }
        const tab = await this.tabs.ensure(session, tabName, found);
        progress.tabCreated = tab.created;
        await session.batchUpdateValues([
            {
                range: a1RowSpan(tab.title, KPI_SHEET_ROWS.labels, 0, 0),
                values: [[key.title]],
            },
            {
                range: a1RowSpan(tab.title, KPI_SHEET_ROWS.codes, 0, 0),
                values: [[key.code]],
            },
        ]);
        progress.probeWritten = true;
    }
}
