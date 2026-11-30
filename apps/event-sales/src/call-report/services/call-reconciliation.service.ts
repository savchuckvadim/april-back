import { Injectable, Logger } from '@nestjs/common';
import {
    AiService,
    TranscriptionCallStateService,
    type AiEntityDto,
} from '@lib/call-lib';
import type { CallReconciliation } from '@lib/call-lib/call-report/call-catch-up';
import {
    buildReconciliation,
    verdictOf,
    type CallVerdict,
} from '../scan/call-reconciliation.util';
import type { CallScanOutcomes } from '../scan/call-scan-outcome';
import { CallReportSettingsService } from './call-report-settings.service';
import type { VoximplantCallRow } from './voximplant-calls.service';

/** Порция расшифровок на один запрос записей ais (IN по transcription_id ограничен). */
const AIS_CHUNK = 500;

/**
 * Сверка звонков телефонии с тем, что есть у нас (режим подсчёта догона):
 * состояние строки расшифровки по каждому звонку, итог по готовым
 * расшифровкам (разобрано, «не разговор о продаже») и список звонков, по
 * которым у нас нет строки. ТОЛЬКО ЧТЕНИЕ из своей базы — ни записей, ни
 * запросов к Битриксу. Сбор счётчиков — чистая функция
 * (scan/call-reconciliation.util).
 */
@Injectable()
export class CallReconciliationService {
    private readonly logger = new Logger(CallReconciliationService.name);

    constructor(
        private readonly callStates: TranscriptionCallStateService,
        private readonly aiService: AiService,
        private readonly settingsService: CallReportSettingsService,
    ) {}

    async build(
        domain: string,
        rows: readonly VoximplantCallRow[],
        outcomes: CallScanOutcomes,
    ): Promise<CallReconciliation> {
        const states = await this.callStates.byActivity(
            domain,
            rows.flatMap(row =>
                row.CRM_ACTIVITY_ID ? [row.CRM_ACTIVITY_ID] : [],
            ),
        );
        const doneIds = [...states.values()]
            .filter(state => state.status === 'done')
            .map(state => state.id);
        const verdicts = await this.verdicts(domain, doneIds);
        return buildReconciliation({ rows, states, verdicts, outcomes });
    }

    /** Итоги по готовым расшифровкам: записи ais порциями, порог уверенности — портала. */
    private async verdicts(
        domain: string,
        transcriptionIds: readonly string[],
    ): Promise<Map<string, CallVerdict>> {
        const verdicts = new Map<string, CallVerdict>();
        if (!transcriptionIds.length) return verdicts;
        const { irrelevantConfidence } =
            await this.settingsService.resolve(domain);
        const byTranscription = new Map<string, AiEntityDto[]>();
        for (let i = 0; i < transcriptionIds.length; i += AIS_CHUNK) {
            const records = await this.aiService.findByTranscriptionIds(
                transcriptionIds.slice(i, i + AIS_CHUNK),
            );
            for (const record of records) {
                const key = String(record.transcription_id ?? '');
                if (!key) continue;
                byTranscription.set(key, [
                    ...(byTranscription.get(key) ?? []),
                    record,
                ]);
            }
        }
        for (const id of transcriptionIds) {
            verdicts.set(
                id,
                verdictOf(byTranscription.get(id) ?? [], irrelevantConfidence),
            );
        }
        this.logger.log(
            `Сверка ${domain}: итоги по ${transcriptionIds.length} готовым расшифровкам`,
        );
        return verdicts;
    }
}
