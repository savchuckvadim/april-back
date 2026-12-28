import { LABEL_OTHER } from '../../labels/bounded-label';
import type {
    FirstLoadReportDto,
    FirstLoadStageDto,
} from '../dto/first-load-report.dto';
import {
    FIRST_LOAD_NONE,
    FIRST_LOAD_PAGES,
    FIRST_LOAD_SECONDS_MAX,
    FIRST_LOAD_STAGES_MAX,
    FIRST_LOAD_VALUES,
} from '../first-load.const';

type Fields = Record<string, unknown>;

const isFields = (value: unknown): value is Fields =>
    typeof value === 'object' && value !== null && !Array.isArray(value);

/** Значение из справочника, иначе `other` (и для чисел, и для объектов). */
const knownOr = (values: readonly string[], value: unknown): string =>
    typeof value === 'string' && values.includes(value) ? value : LABEL_OTHER;

/** Секунды в пределах 0…потолок; не число или меньше нуля — нет. */
const readSeconds = (value: unknown): number | undefined =>
    typeof value === 'number' && Number.isFinite(value) && value >= 0
        ? Math.min(value, FIRST_LOAD_SECONDS_MAX)
        : undefined;

/** Экран — только свой у приложения: пары «чужой экран» не плодят ряды. */
const readPage = (front: string, value: unknown): string => {
    const pages: Partial<Record<string, readonly string[]>> = FIRST_LOAD_PAGES;
    return knownOr(pages[front] ?? [], value);
};

const readStages = (value: unknown): FirstLoadStageDto[] => {
    if (!Array.isArray(value)) return [];
    const stages = new Map<string, number>();
    for (const item of value.slice(0, FIRST_LOAD_STAGES_MAX) as unknown[]) {
        if (!isFields(item)) continue;
        const stage = knownOr(FIRST_LOAD_VALUES.stage, item.stage);
        const seconds = readSeconds(item.seconds);
        if (seconds !== undefined && !stages.has(stage)) {
            stages.set(stage, seconds);
        }
    }
    return [...stages].map(([stage, seconds]) => ({ stage, seconds }));
};

/** sendBeacon шлёт text/plain — внутри тот же JSON. */
const parseBody = (body: unknown): unknown => {
    if (typeof body !== 'string') return body;
    try {
        return JSON.parse(body) as unknown;
    } catch {
        return null;
    }
};

/**
 * Тело замера → проверенный отчёт: берутся только известные поля, значение
 * вне справочника — `other`, секунды — в пределах потолка. Прислать сюда
 * могут что угодно (ручка открытая), поэтому ничего не бросает; не объект
 * или пустое тело — null.
 */
export function readFirstLoadReport(body: unknown): FirstLoadReportDto | null {
    const raw = parseBody(body);
    if (!isFields(raw) || Object.keys(raw).length === 0) return null;
    const front = knownOr(FIRST_LOAD_VALUES.front, raw.front);
    return {
        front,
        page: readPage(front, raw.page),
        result: knownOr(FIRST_LOAD_VALUES.result, raw.result),
        delivery: knownOr(FIRST_LOAD_VALUES.delivery, raw.delivery),
        source: knownOr(FIRST_LOAD_VALUES.source, raw.source),
        tab: knownOr(FIRST_LOAD_VALUES.tab, raw.tab ?? FIRST_LOAD_NONE),
        seconds: readSeconds(raw.seconds),
        stages: readStages(raw.stages),
    };
}
