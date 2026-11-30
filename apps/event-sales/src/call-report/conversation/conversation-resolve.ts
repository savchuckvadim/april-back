import type { TranscriptionPipelineView } from '@lib/call-lib';
import type { CallReportAnalyzeStagePayload } from '../use-cases/call-report-pipeline.use-case';
import { knownRecordIdsOf } from './conversation-job.util';
import type { ConversationSourceService } from './conversation-source.service';
import type { ConversationResolution } from './conversation-source.types';

/**
 * Разговор для записи на стадии ANALYZE: подтверждённый состав из задания
 * (его положила ранняя запись) читается без обращения к модели, а если
 * состава в задании нет, запись в нём не последняя или он не прочитался —
 * обычная сборка с проверкой соседних записей.
 */
export async function resolveForJob(
    source: Pick<ConversationSourceService, 'resolve' | 'resolveKnown'>,
    payload: CallReportAnalyzeStagePayload,
    row: TranscriptionPipelineView,
): Promise<ConversationResolution | null> {
    const known = knownRecordIdsOf(payload, row.id);
    const resolved =
        known === null
            ? null
            : await source.resolveKnown(payload.domain, known);

    return resolved ?? source.resolve(payload.domain, Number(row.id));
}
