/**
 * «Потребности не выявлены» — одно правило для списка разобранных звонков
 * (бейдж needs_missing) и страницы звонка (строка «Потребности» в итогах
 * разговора). Чистые функции; считаются при чтении, поэтому действуют и на
 * разборы, записанные раньше.
 */
import type { CallReportSectionCode } from '@lib/portal-lib/pbx/pbx-aicall-smart';
import { isConnectionLostOutcome } from '@lib/portal-lib/pbx/pbx-aicall-smart/type/call-report-connection-lost.util';
import type { CallBadgeState } from './call-badges.evaluate';

/** Раздел разбора «Выявление потребностей». */
export const CALL_BADGE_NEEDS_SECTION: CallReportSectionCode = 'NEEDS';

/** Что нужно знать о разборе, чтобы судить о потребностях. */
export interface NeedsMissingSource {
    /** Модель: потребности выявлены; нет признака — null или undefined. */
    needsFound: boolean | null | undefined;
    /** Актуальность раздела «Потребности»; раздела нет — null. */
    needsRelevance: number | null;
    /** Исход разговора (код справочника); нет — null или undefined. */
    outcome: string | null | undefined;
}

/** Актуальность раздела «Потребности» среди разделов разбора; нет — null. */
export function needsRelevanceOf(
    sections: readonly { section: string; relevance: number }[],
): number | null {
    return (
        sections.find(section => section.section === CALL_BADGE_NEEDS_SECTION)
            ?.relevance ?? null
    );
}

/**
 * Почему о потребностях судить не по чему: раздел неактуален для этого
 * звонка (`section_irrelevant`) или исход — «связь прервалась»
 * (`connection_lost`: разговор оборвался до результата, дошёл ли он до
 * потребностей — не видно).
 */
export const NEEDS_UNJUDGEABLE_REASONS = [
    'section_irrelevant',
    'connection_lost',
] as const;
export type NeedsUnjudgeableReason = (typeof NEEDS_UNJUDGEABLE_REASONS)[number];

/**
 * Почему судить о потребностях не по чему; можно судить — null. Раздел
 * неактуален — это главнее обрыва связи. Сбой «связь прервалась» в списке
 * сбоев не в счёт: в склеенном разговоре модель иногда помечает им
 * разделитель записей.
 */
export function needsUnjudgeableReason(
    source: Pick<NeedsMissingSource, 'needsRelevance' | 'outcome'>,
): NeedsUnjudgeableReason | null {
    if (source.needsRelevance !== null && source.needsRelevance <= 0) {
        return 'section_irrelevant';
    }

    return isConnectionLostOutcome({ outcome: source.outcome ?? null })
        ? 'connection_lost'
        : null;
}

/** Судить о потребностях не по чему (needsUnjudgeableReason не null). */
export const isNeedsUnjudgeable = (
    source: Pick<NeedsMissingSource, 'needsRelevance' | 'outcome'>,
): boolean => needsUnjudgeableReason(source) !== null;

/**
 * «Потребности не выявлены»: «да» — модель сказала «не выявлены», и судить
 * есть по чему; «нет» — выявлены; «неизвестно» — признака нет или судить не
 * по чему (isNeedsUnjudgeable).
 */
export function needsMissingState(source: NeedsMissingSource): CallBadgeState {
    if (
        source.needsFound === null ||
        source.needsFound === undefined ||
        isNeedsUnjudgeable(source)
    ) {
        return 'unknown';
    }

    return source.needsFound ? 'no' : 'yes';
}
