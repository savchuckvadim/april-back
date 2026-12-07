/**
 * Тип звонка, заданный вручную при переразборе по списку (07.12.2026):
 * классификатор ошибся — человек задаёт тип для отдельных номеров списка,
 * звонок переразбирается по заданию и методике этого типа, а код
 * сохраняется в `user_result` записи разбора (`manualCallType`) и действует
 * при следующих переразборах (тип задания читается сначала из него).
 *
 * Набор допустимых кодов выводится из CALL_REPORT_CALL_TYPE_CODES: всё,
 * кроме нерелевантного звонка — такой звонок не разбирается, переразбирать
 * его нечем. Чистые типы и функции без DI.
 */
import {
    CALL_REPORT_CALL_TYPE_CODES,
    type CallReportCallTypeCode,
} from '@lib/portal-lib/pbx/pbx-aicall-smart/type/pbx-aicall-smart.type';
import { normalizeTranscriptionId } from './reanalysis-list.types';

/** Типы, которые вручную не задаются: нерелевантный звонок не разбирается. */
export const REANALYSIS_NOT_MANUAL_CALL_TYPES = [
    'irrelevant',
] as const satisfies readonly CallReportCallTypeCode[];

/** Код типа звонка, который можно задать переразбору вручную. */
export type ReanalysisManualCallType = Exclude<
    CallReportCallTypeCode,
    (typeof REANALYSIS_NOT_MANUAL_CALL_TYPES)[number]
>;

const isManualCode = (
    code: CallReportCallTypeCode,
): code is ReanalysisManualCallType =>
    !(REANALYSIS_NOT_MANUAL_CALL_TYPES as readonly string[]).includes(code);

/** Коды, которые можно задать переразбору вручную, — в порядке реестра. */
export const REANALYSIS_MANUAL_CALL_TYPE_CODES: readonly ReanalysisManualCallType[] =
    CALL_REPORT_CALL_TYPE_CODES.filter(isManualCode);

/**
 * Поле `user_result` записи `agent-analysis`: тип звонка, заданный вручную.
 * Переносится в каждую следующую запись переразбора, пока его не сменят.
 */
export const REANALYSIS_MANUAL_CALL_TYPE_FIELD = 'manualCallType';

/** Тип звонка, заданный для одного номера списка. */
export interface ReanalysisListCallType {
    /** Номер транскрипции без ведущих нулей. */
    transcriptionId: string;
    callType: ReanalysisManualCallType;
}

/** Нагрузка джобы: номер транскрипции → заданный код типа. */
export type ReanalysisCallTypeMap = Record<string, ReanalysisManualCallType>;

/** Код из набора ручных типов. */
export function isReanalysisManualCallType(
    value: unknown,
): value is ReanalysisManualCallType {
    return (
        typeof value === 'string' &&
        (REANALYSIS_MANUAL_CALL_TYPE_CODES as readonly string[]).includes(value)
    );
}

/** Ручной тип звонка записи разбора; нет или не из набора — null. */
export function manualCallTypeOf(
    userResult: unknown,
): ReanalysisManualCallType | null {
    if (typeof userResult !== 'object' || userResult === null) return null;
    const value = (userResult as Record<string, unknown>)[
        REANALYSIS_MANUAL_CALL_TYPE_FIELD
    ];
    return isReanalysisManualCallType(value) ? value : null;
}

/** Поле ручного типа для `user_result`; типа нет — пустой объект. */
export function manualCallTypeField(
    callType: ReanalysisManualCallType | null,
): Partial<
    Record<typeof REANALYSIS_MANUAL_CALL_TYPE_FIELD, ReanalysisManualCallType>
> {
    return callType === null
        ? {}
        : { [REANALYSIS_MANUAL_CALL_TYPE_FIELD]: callType };
}

/** Элементы запроса → карта нагрузки (номера без ведущих нулей). */
export function reanalysisCallTypeMap(
    items: readonly ReanalysisListCallType[],
): ReanalysisCallTypeMap {
    const map: ReanalysisCallTypeMap = {};
    for (const item of items) {
        map[normalizeTranscriptionId(item.transcriptionId)] = item.callType;
    }
    return map;
}

/** Карта нагрузки → элементы (ответ запуска и статус); нет карты — пусто. */
export function reanalysisCallTypeItems(
    map: ReanalysisCallTypeMap | undefined,
): ReanalysisListCallType[] {
    return Object.entries(map ?? {})
        .filter(([, callType]) => isReanalysisManualCallType(callType))
        .map(([transcriptionId, callType]) => ({ transcriptionId, callType }));
}

/**
 * Тип, заданный номеру в нагрузке джобы; не задан или код не из набора
 * (нагрузка из очереди не проверялась валидатором) — null.
 */
export function assignedCallTypeOf(
    map: ReanalysisCallTypeMap | undefined,
    transcriptionId: string,
): ReanalysisManualCallType | null {
    if (map === undefined) return null;
    const value: unknown = map[normalizeTranscriptionId(transcriptionId)];
    return isReanalysisManualCallType(value) ? value : null;
}
