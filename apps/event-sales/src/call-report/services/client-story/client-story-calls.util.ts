import type { CallReportCallTypeCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import type { CallPassportHistoryItem } from '../call-context-history.types';
import type { HistoryRow } from '../call-context-history.util';
import {
    callTypeOfRecords,
    type CallTypeRecordLike,
} from '../call-family-context.util';

/**
 * Был ли среди прошлых разобранных звонков связки показ (звонок типа
 * «Презентация») — чистая функция без DI.
 */

const PRESENTATION_CALL_TYPE: CallReportCallTypeCode = 'presentation';

export interface PresentationCallInput {
    /** Прошлые расшифровки связки (новые первыми). */
    previous: readonly HistoryRow[];
    /** Звонки, оставшиеся в истории и запасе (без записей того же разговора). */
    kept: readonly CallPassportHistoryItem[];
    /** Записи ais этих расшифровок. */
    records: readonly CallTypeRecordLike[];
    /** Начало текущего звонка: звонки после него — не «раньше». */
    callStartedAt: Date | string | null | undefined;
}

/**
 * Дата («ДД.ММ.ГГГГ») самого свежего прошлого звонка связки с типом
 * «Презентация» (тип — итог разбора или классификатора). Дата звонка
 * неизвестна — null; таких звонков нет — undefined.
 */
export function presentationCallDate(
    input: PresentationCallInput,
): string | null | undefined {
    const kept = new Set(input.kept.map(item => item.transcriptionId));
    const current = input.callStartedAt
        ? new Date(input.callStartedAt).getTime()
        : null;
    const found = input.previous.find(row => {
        if (!kept.has(row.id)) return false;
        const at = row.callStartedAt
            ? new Date(row.callStartedAt).getTime()
            : null;
        if (current !== null && at !== null && at >= current) return false;
        return (
            callTypeOfRecords(input.records, row.id) === PRESENTATION_CALL_TYPE
        );
    });
    if (!found) return undefined;
    return found.callStartedAt
        ? new Date(found.callStartedAt).toLocaleDateString('ru-RU')
        : null;
}
