/**
 * Журнал сохранений старым окном планов (`targets/save`) у портала, где
 * уже есть нормы: что сохранили (сотрудник × показатель → значение, пусто
 * тоже), когда и при каком периоде задания плана. Применение журнала
 * превращает каждую запись в ЛИЧНУЮ норму сотрудника — «последнее явное
 * решение»:
 *  - срок — период задания плана на момент сохранения (месяц, квартал, год);
 *  - значение — сохранённое (пусто и 0 → 0);
 *  - действует с самой поздней даты начала среди норм этого сотрудника и
 *    показателя (личных и «для всех»), начавшихся не раньше начала периода
 *    сохранения и не позже дня сохранения; таких нет — с начала периода
 *    (местный день портала). Так сохранение перекрывает норму руководителя
 *    с 05.12, а 01–04.12 остаётся прежняя норма;
 *  - момент создания версии — момент сохранения: при равной дате начала
 *    действует созданная позже (норма руководителя, заведённая после
 *    сохранения, остаётся действующей);
 *  - на эту дату у сотрудника уже действует норма с тем же сроком и
 *    значением — новая не создаётся (повтор не плодит дублей).
 * Записи вне пределов integer-поля (сотрудник или значение больше 2³¹ − 1)
 * — битые: при разборе отбрасываются. Чистые функции.
 */
import {
    findPlanIndicator,
    PLAN_PERIOD_TYPES,
    type PlanIndicatorCode,
    type PlanPeriodType,
} from '../../constants/plan-indicators.const';
import type { PlanTargetSaveItemDto } from '../../dto/plan-targets.dto';
import {
    isPlanFieldValue,
    isPlanUserId,
    PLAN_PERIOD_TYPE_NORM_UNIT,
    type PlanNormPeriodUnit,
} from '../constants/plan-days.const';
import { planNormPeriodOf } from './plan-calendar.util';
import type { PlanNormRecord } from './plan-days.types';
import {
    periodTypeOf,
    roundToCents,
    type PlanNormDraft,
    type PlanPeriodConfig,
} from './plan-legacy.util';
import { normTimeline, pickNorm } from './plan-norm-select.util';

/** Запись журнала: сотрудник × показатель → сохранённое значение. */
export interface PlanJournalEntry {
    userId: number;
    code: PlanIndicatorCode;
    /** Сохранённое значение; пусто — null (станет нормой 0). */
    value: number | null;
    /** Период задания плана на момент сохранения. */
    periodType: PlanPeriodType;
}

/** Одно сохранение старым окном планов — одна строка журнала. */
export interface PlanJournalRecord {
    /** Момент сохранения (ISO 8601). */
    savedAt: string;
    /**
     * Кто сохранял: requesterUserId, только если он совпал с пользователем
     * сессии портала; иначе null.
     */
    savedBy: number | null;
    entries: PlanJournalEntry[];
}

/** Разобранная строка журнала и сколько её записей отброшено как битые. */
export interface PlanJournalParsed {
    record: PlanJournalRecord;
    dropped: number;
}

/** Запись журнала к применению: сохранение и его местный день портала. */
export interface PlanJournalDated {
    record: PlanJournalRecord;
    /** Местный день портала в момент сохранения (YYYY-MM-DD). */
    savedDay: string;
}

/** Изменение плана для журнала: сотрудник × показатель → значение. */
export type PlanJournalItem = Pick<
    PlanTargetSaveItemDto,
    'userId' | 'code' | 'value'
>;

/** Поля планов сотрудника, прочитанные из Битрикса. */
export interface PlanJournalFieldUser {
    userId: number;
    values: readonly { code: string; value: number | null }[];
}

/**
 * Изменения из запроса → записи журнала: значение — последнее по
 * сотруднику и показателю (как при записи в поля), период — из конфига
 * на момент сохранения.
 */
export function journalEntriesOf(
    items: readonly PlanJournalItem[],
    config: PlanPeriodConfig,
): PlanJournalEntry[] {
    const byKey = new Map<string, PlanJournalEntry>();
    for (const item of items) {
        byKey.set(`${item.userId}|${item.code}`, {
            userId: item.userId,
            code: item.code,
            value: item.value ?? null,
            periodType: periodTypeOf(config, item.code),
        });
    }
    return [...byKey.values()];
}

/**
 * Смена периода задания плана при выключенной настройке: текущие значения
 * полей сменивших период показателей у ростера → изменения для журнала
 * (период — новый, из конфига на момент записи). Пустое поле — пропуск
 * (плана нет — нормы 0 не появится), значение вне integer-поля — пропуск.
 */
export function periodChangeJournalItems(
    users: readonly PlanJournalFieldUser[],
    codes: readonly PlanIndicatorCode[],
): PlanJournalItem[] {
    return users.flatMap(user =>
        isPlanUserId(user.userId)
            ? codes.flatMap(code => {
                  const value =
                      user.values.find(item => item.code === code)?.value ??
                      null;
                  return isPlanFieldValue(value)
                      ? [{ userId: user.userId, code, value }]
                      : [];
              })
            : [],
    );
}

const isRecord = (value: unknown): value is Record<string, unknown> =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

const isPeriodType = (value: unknown): value is PlanPeriodType =>
    (PLAN_PERIOD_TYPES as readonly unknown[]).includes(value);

/** Запись журнала; битая или вне пределов integer-поля — null. */
function parseEntry(raw: unknown): PlanJournalEntry | null {
    if (!isRecord(raw)) return null;
    const code =
        typeof raw.code === 'string' ? findPlanIndicator(raw.code)?.code : null;
    const { userId, value, periodType } = raw;
    if (
        !isPlanUserId(userId) ||
        !code ||
        !isPeriodType(periodType) ||
        !(value === null || isPlanFieldValue(value))
    ) {
        return null;
    }
    return { userId, code, value, periodType };
}

/**
 * JSON строки журнала → запись: битые записи (чужой код, сотрудник или
 * значение вне integer-поля) отбрасываются, остальные применяются; сама
 * строка битая (нет момента или списка) — null.
 */
export function parseJournalRecord(raw: unknown): PlanJournalParsed | null {
    if (!isRecord(raw) || typeof raw.savedAt !== 'string') return null;
    if (Number.isNaN(Date.parse(raw.savedAt)) || !Array.isArray(raw.entries)) {
        return null;
    }
    const parsed = raw.entries.map(parseEntry);
    const entries = parsed.filter(
        (entry): entry is PlanJournalEntry => entry !== null,
    );
    return {
        record: {
            savedAt: raw.savedAt,
            savedBy: isPlanUserId(raw.savedBy) ? raw.savedBy : null,
            entries,
        },
        dropped: parsed.length - entries.length,
    };
}

/**
 * Дата начала нормы из журнала: самая поздняя дата начала среди норм
 * сотрудника и показателя (личных и общих) в окне [начало периода
 * сохранения, день сохранения]; нет — начало периода.
 */
export function journalValidFrom(
    known: readonly PlanNormRecord[],
    entry: Pick<PlanJournalEntry, 'userId' | 'code'>,
    unit: PlanNormPeriodUnit,
    savedDay: string,
): string {
    const periodStart = planNormPeriodOf(unit, savedDay).from;
    let validFrom = periodStart;
    for (const norm of known) {
        if (norm.code !== entry.code) continue;
        if (norm.userId !== null && norm.userId !== entry.userId) continue;
        if (norm.validFrom < periodStart || norm.validFrom > savedDay) continue;
        if (norm.validFrom > validFrom) validFrom = norm.validFrom;
    }
    return validFrom;
}

/**
 * Одно сохранение → личные нормы при уже известных нормах (`known` — из
 * базы и применённых раньше строк журнала; не меняется). Повтор той же
 * записи внутри сохранения не бывает — записи уникальны по сотруднику и
 * показателю.
 */
export function journalRowDrafts(
    { record, savedDay }: PlanJournalDated,
    known: readonly PlanNormRecord[],
): PlanNormDraft[] {
    const createdAt = Date.parse(record.savedAt);
    return record.entries.flatMap(entry => {
        const unit = PLAN_PERIOD_TYPE_NORM_UNIT[entry.periodType];
        const validFrom = journalValidFrom(known, entry, unit, savedDay);
        const value = roundToCents(entry.value ?? 0);
        const acting = pickNorm(
            normTimeline(known, entry.userId, entry.code),
            validFrom,
        );
        if (acting && acting.unit === unit && acting.value === value) {
            return [];
        }
        return [
            {
                userId: entry.userId,
                code: entry.code,
                unit,
                value,
                validFrom,
                createdBy: record.savedBy,
                createdAt,
            },
        ];
    });
}

/** Черновик нормы из журнала → запись расчёта (для следующих строк). */
export const journalDraftRecord = (
    draft: PlanNormDraft,
    id: string,
): PlanNormRecord => ({
    ...draft,
    id,
    createdAt: draft.createdAt ?? 0,
});

/**
 * Журнал (по порядку сохранений) → личные нормы: каждая строка видит
 * нормы из базы и созданные предыдущими строками.
 */
export function journalNormDrafts(
    journal: readonly PlanJournalDated[],
    existing: readonly PlanNormRecord[],
): PlanNormDraft[] {
    const known: PlanNormRecord[] = [...existing];
    const drafts: PlanNormDraft[] = [];
    for (const dated of journal) {
        for (const draft of journalRowDrafts(dated, known)) {
            drafts.push(draft);
            known.push(journalDraftRecord(draft, `journal-${drafts.length}`));
        }
    }
    return drafts;
}
