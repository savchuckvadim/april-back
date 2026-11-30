/**
 * Разговор из нескольких записей в разделе «Разборы звонков»: связь
 * оборвалась, менеджер перезвонил — разбор всего разговора лежит у ГЛАВНОЙ
 * (последней) записи. Ранняя запись показывается отдельной строкой без
 * оценки, бейджей и пунктов методики — с номером главной записи и своим
 * порядковым номером. Чистые функции без DI.
 *
 * Читатели готовы к строкам без новых полей (старая форма выборки, обычные
 * звонки): отсутствие `mainTranscriptionId` — это «не ранняя запись».
 */
import type { DatedEarlyRecord } from '@lib/sales-ai-analytics';
import { normalizeUserId } from '../domain/access/perimeter.util';
import { encodePoints } from './calls-list-points.util';
import type { CallListQuery, CallListRow } from './calls-list.types';

/** Длительность строки списка: положительные секунды, округлённые; иначе null. */
export function listDurationOf(value: number | null): number | null {
    return typeof value === 'number' && value > 0 ? Math.round(value) : null;
}

/** Строка — ранняя запись разговора (не звонок). */
export const isEarlyRow = (
    row: Pick<CallListRow, 'mainTranscriptionId'>,
): boolean => row.mainTranscriptionId !== undefined;

/** Только звонки: ранние записи разговоров отброшены. */
export const callRowsOf = <T extends Pick<CallListRow, 'mainTranscriptionId'>>(
    rows: readonly T[],
): T[] => rows.filter(row => !isEarlyRow(row));

/**
 * Звонок, на страницу которого ведёт строка: у ранней записи — главная
 * запись разговора (разбор лежит там), у остальных — сама строка.
 */
export const linkIdOf = (
    row: Pick<CallListRow, 'transcriptionId' | 'mainTranscriptionId'>,
): string => row.mainTranscriptionId ?? row.transcriptionId;

/**
 * Ранние записи → строки списка: без оценки, бейджей и пунктов методики
 * (у пунктов — «не проверялся» на каждый код), с номером главной записи и
 * порядком в разговоре. Тип звонка — свой, из классификатора.
 */
export function buildEarlyRows(
    records: readonly DatedEarlyRecord[],
    pointCodes: readonly string[],
): CallListRow[] {
    const unchecked = encodePoints(undefined, pointCodes);
    return records.map(record => ({
        transcriptionId: record.transcriptionId,
        managerId: normalizeUserId(record.managerId),
        startedAt: record.callStartedAt.toISOString(),
        durationSec: listDurationOf(record.durationSec),
        callType: record.callType,
        aiScore: null,
        badges: [],
        points: unchecked,
        mainTranscriptionId: record.mainTranscriptionId,
        recordOrder: record.order,
    }));
}

/**
 * Ранние записи видны только в обычном просмотре: фильтр по оценке,
 * бейджам, пунктам методики или отзывам руководителя их скрывает (у них
 * нет ни оценки, ни бейджей, ни отзывов). Период, менеджеры и тип звонка
 * действуют на них как на обычные строки.
 */
export function earlyRowsVisible(
    query: Pick<
        CallListQuery,
        'scoreMin' | 'scoreMax' | 'review' | 'badges' | 'points'
    >,
): boolean {
    return (
        query.scoreMin === null &&
        query.scoreMax === null &&
        query.review === 'any' &&
        query.badges.length === 0 &&
        query.points.length === 0
    );
}
