import { Injectable, Logger } from '@nestjs/common';
import {
    a1ColumnsFrom,
    a1RowSpan,
    a1Rows,
    GoogleSheetsClient,
    type GoogleSpreadsheetSession,
} from '@lib/google-sheets';
import { KpiDayStorePortalResolver } from '@lib/kpi-day-store';
import {
    KPI_SHEET_FIXED_COLUMN,
    KPI_SHEET_FIXED_COLUMNS,
    KPI_SHEET_LOG_TAG,
    KPI_SHEET_ROWS,
} from '../constants/kpi-sheet.const';
import {
    KPI_SHEET_ERROR,
    kpiSheetErrorCodeOf,
    kpiSheetErrorMessage,
    kpiSheetErrorText,
} from '../constants/kpi-sheet-messages.const';
import {
    assertKpiSheetLayout,
    assertKpiSheetRowsAttached,
    kpiSheetDateColumn,
} from '../lib/kpi-sheet-guards.util';
import { settingsNotes } from '../lib/kpi-sheet-views.util';
import type { KpiSheetCheckResult } from '../types/kpi-sheet-admin.type';
import { KpiSheetSettingsReader } from './kpi-sheet-settings.reader';
import { KpiSheetTabService } from './kpi-sheet-tab.service';

/** Что узнала проверка до сбоя (или целиком). */
interface CheckProgress {
    fileTitle: string | null;
    tabExisted: boolean;
    tabCreated: boolean;
    tabAdopted: boolean;
    probeWritten: boolean;
}

/**
 * «Проверить доступ» из админки — синхронно и только Google (Битрикс и
 * хранилище не трогаются): файл открывается (название), наш лист есть
 * (нет — создаётся с меткой и шапкой; без метки — та же проверка, что у
 * записи), ПРОБНАЯ запись в служебную ячейку нашего листа — права
 * «Читатель» вместо «Редактор» ловятся сразу, а не ночью. Ответ —
 * через прокси ли и за сколько; ошибки — русскими текстами.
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
            tabAdopted: false,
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
            await this.probe(session, settings.tabName, domain, progress);
            return {
                ...base,
                ...progress,
                ok: true,
                errorCode: null,
                message: progress.tabCreated
                    ? `Доступ есть: лист «${settings.tabName}» создан, пробная запись прошла.`
                    : progress.tabAdopted
                      ? `Доступ есть: лист «${settings.tabName}» принят как наш (поставлена метка портала), пробная запись прошла.`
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
                message: kpiSheetErrorMessage(error, account.clientEmail),
                viaProxy: base.viaProxy || session.stats.viaProxy,
                ms: Date.now() - started,
                requests: session.stats.requests,
            };
        }
    }

    /**
     * Файл → наш лист: нет — создать с меткой и шапкой; есть — та же
     * проверка, что у записи (`claim`: метка или раскладка, сдвиг колонок,
     * перемешанные строки, стёртая шапка), свой лист без метки — принять
     * (метка). Пробная запись: на СОВСЕМ пустом листе (чтение всего листа,
     * как в `claim`) — A1:A2 (подпись и код ключа), на нашем — только A2 =
     * код. Шаги — в progress.
     */
    private async probe(
        session: GoogleSpreadsheetSession,
        tabName: string,
        owner: string,
        progress: CheckProgress,
    ): Promise<void> {
        const found = await this.tabs.find(session, tabName);
        progress.fileTitle = found.fileTitle;
        progress.tabExisted = found.tab !== null;
        const key = KPI_SHEET_FIXED_COLUMN.key;
        const codeCell = (title: string) => ({
            range: a1RowSpan(title, KPI_SHEET_ROWS.codes, 0, 0),
            values: [[key.code]],
        });
        if (!found.tab) {
            const tab = await this.tabs.ensure(session, tabName, owner, found);
            progress.tabCreated = tab.created;
            await session.batchUpdateValues([codeCell(tab.title)]);
            progress.probeWritten = true;
            return;
        }
        const tab = found.tab;
        const [headerRange, keysRange] = await session.batchGetValues([
            a1Rows(tab.title, KPI_SHEET_ROWS.labels, KPI_SHEET_ROWS.codes),
            a1ColumnsFrom(
                tab.title,
                0,
                KPI_SHEET_FIXED_COLUMNS.length - 1,
                KPI_SHEET_ROWS.firstData,
            ),
        ]);
        const header = headerRange?.values ?? [];
        const keys = keysRange?.values ?? [];
        const claim = await this.tabs.claim(session, tab, owner, header, keys);
        assertKpiSheetLayout(header);
        const dateColumn = kpiSheetDateColumn(header);
        if (dateColumn === null) {
            this.logger.warn(
                `${KPI_SHEET_LOG_TAG} ${owner}: на листе «${tab.title}» нет колонки «Дата» — вернётся при записи, сверка строк пропущена`,
            );
        } else if (dateColumn < KPI_SHEET_FIXED_COLUMNS.length) {
            assertKpiSheetRowsAttached(
                keys,
                keys.map(row => row[dateColumn]),
            );
        }
        if (claim.requests.length) {
            await session.batchUpdate(claim.requests, 'метка нашего листа');
            progress.tabAdopted = true;
        }
        // A1:A2 — только на совсем пустом листе; на нашем — только A2 = код.
        await session.batchUpdateValues(
            !claim.empty
                ? [codeCell(tab.title)]
                : [
                      {
                          range: a1RowSpan(
                              tab.title,
                              KPI_SHEET_ROWS.labels,
                              0,
                              0,
                          ),
                          values: [[key.title]],
                      },
                      codeCell(tab.title),
                  ],
        );
        progress.probeWritten = true;
    }
}
