import { PbxSalesKpiListFieldItemCode } from '@lib/portal-lib/pbx/pbx-sales-kpi-list/type/pbx-sales-kpi-list-field.type';
import type { SalesListRecord } from '@lib/portal-lib/pbx/pbx-sales-list-reader';
import type { ETimeZone } from '@lib/shared/lib/date';
import {
    CallReportCallTypeCode,
    CallReportLinkStatusCode,
} from '../config/call-report-smart.config';
import { recordLatestMoment, recordMoment } from './call-list-date.util';
import {
    CALL_LIST_CONFIRMED_MAX_HOURS,
    CALL_LIST_EVENT_TYPES_BY_CALL_TYPE,
} from './call-report-list-truth.types';

/**
 * Выбор записи списка отчётности («ОП История» / «ОП KPI») для звонка —
 * чистые правила, без Битрикса.
 *
 * Порядок кандидатов: совпал тип события → совпал ответственный → запись
 * сделана после начала звонка → ближе по времени.
 *
 * «После начала звонка» (решение владельца 08.12.2026): менеджер отчитывается
 * во время разговора или после него, поэтому запись, сделанная ДО звонка, —
 * это отчёт о предыдущем событии или план. Раньше запись за два часа до
 * звонка была так же хороша, как через два часа после: при равных типе и
 * ответственном выигрывала та, что ближе, пусть и более ранняя. Теперь
 * запись после начала звонка выигрывает у более ранней — в пределах окна
 * «та же запись о том же событии» (CALL_LIST_CONFIRMED_MAX_HOURS: отчёт
 * могли написать и на следующий день). Дальше окна порядок прежний, по
 * близости: запись через двое суток не лучше записи за минуту до звонка.
 */

const HOUR_MS = 60 * 60_000;
const CONFIRMED_MAX_MS = CALL_LIST_CONFIRMED_MAX_HOURS * HOUR_MS;

/** Вход ранжирования кандидатов одного списка. */
export interface CallListRankInput {
    records: readonly SalesListRecord[];
    /** Ссылки клиента звонка — страховка от «сервер проигнорировал фильтр». */
    crmRefs: ReadonlySet<string>;
    /** Начало звонка (мс). */
    callAt: number;
    /** Пояс портала: в нём читаются даты записей без пояса. */
    portalTz: ETimeZone;
    callerId?: string | number | null;
    callType?: string | null;
}

/** Итог ранжирования: лучшая запись, её статус и остальные кандидаты. */
export interface CallListRankResult {
    best: SalesListRecord | null;
    status: CallReportLinkStatusCode;
    rest: SalesListRecord[];
}

/** Кандидат с признаками, по которым он сравнивается с остальными. */
interface RankedRecord {
    record: SalesListRecord;
    distanceMs: number;
    typeMatch: boolean;
    responsibleMatch: boolean;
    afterCall: boolean;
}

/** Коды типов событий списка, ожидаемые для типа звонка. */
export function callListEventTypes(
    callType: string | null | undefined,
): readonly PbxSalesKpiListFieldItemCode<'event_type'>[] | undefined {
    if (!callType) return undefined;
    return CALL_LIST_EVENT_TYPES_BY_CALL_TYPE[
        callType as CallReportCallTypeCode
    ];
}

/**
 * Запись сделана после начала звонка и не позже окна «та же запись о том же
 * событии». У записи только с датой время внутри дня неизвестно: она «после»,
 * если звонок начался до конца её дня по часам портала.
 */
function madeAfterCall(
    record: SalesListRecord,
    callAt: number,
    portalTz: ETimeZone,
): boolean {
    const earliest = recordMoment(record, portalTz);
    const latest = recordLatestMoment(record, portalTz);
    if (earliest === null || latest === null) return false;
    return latest >= callAt && earliest - callAt <= CONFIRMED_MAX_MS;
}

/** Порядок кандидатов: тип события, ответственный, «после звонка», близость. */
function byRank(a: RankedRecord, b: RankedRecord): number {
    return (
        Number(b.typeMatch) - Number(a.typeMatch) ||
        Number(b.responsibleMatch) - Number(a.responsibleMatch) ||
        Number(b.afterCall) - Number(a.afterCall) ||
        a.distanceMs - b.distanceMs
    );
}

/**
 * Выбор записи списка: только записи, действительно ссылающиеся на клиента
 * звонка, по порядку из шапки файла. `confirmed` — запись в пределах окна
 * (сутки с запасом) с совпавшим типом или ответственным, иначе `suspected`.
 */
export function rankCallListRecords(
    input: CallListRankInput,
): CallListRankResult {
    const wantedTypes = callListEventTypes(input.callType);
    const ranked = input.records
        .filter(record => record.crmRefs.some(ref => input.crmRefs.has(ref)))
        .map((record): RankedRecord => {
            const at = recordMoment(record, input.portalTz);
            return {
                record,
                distanceMs:
                    at === null ? Infinity : Math.abs(at - input.callAt),
                typeMatch: Boolean(
                    record.eventTypeCode &&
                        wantedTypes?.some(
                            code => code === record.eventTypeCode,
                        ),
                ),
                responsibleMatch: Boolean(
                    input.callerId &&
                        record.responsibleId &&
                        String(record.responsibleId) === String(input.callerId),
                ),
                afterCall: madeAfterCall(record, input.callAt, input.portalTz),
            };
        })
        .sort(byRank);
    const top = ranked[0];
    if (!top) return { best: null, status: 'suspected', rest: [] };
    const inWindow = top.distanceMs <= CONFIRMED_MAX_MS;
    return {
        best: top.record,
        status:
            inWindow && (top.typeMatch || top.responsibleMatch)
                ? 'confirmed'
                : 'suspected',
        rest: ranked.slice(1).map(item => item.record),
    };
}
