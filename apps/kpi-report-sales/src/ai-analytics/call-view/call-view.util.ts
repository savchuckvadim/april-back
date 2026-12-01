/**
 * Вид разбора звонка для зрителя: кому отдаются рекомендации и какие
 * бейджи списка скрыты настройками портала. Чистые функции.
 */
import {
    CALL_BADGE_WEAK_SECTIONS,
    type CallBadgeId,
} from '@lib/sales-ai-analytics';
import {
    CALL_VIEW_DEFAULTS,
    type CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import { AI_ANALYTICS_LEADER_ROLES } from '../constants/ai-analytics.const';
import type { RequesterAccess } from '../domain/access/perimeter.util';
import type { CallView } from './call-view.types';

/** Бейджи «Слабо: раздел» — раздел общего разбора оценён на 5 из 10 и ниже. */
export const CALL_VIEW_BASE_BADGE_IDS = Object.keys(
    CALL_BADGE_WEAK_SECTIONS,
) as readonly CallBadgeId[];

/**
 * Бейджи, чей смысл — порог оценки: «Оценка срезана» и «Слабо: раздел».
 * Скрываются вместе с оценками.
 */
export const CALL_VIEW_SCORE_BADGE_IDS: readonly CallBadgeId[] = [
    'capped',
    ...CALL_VIEW_BASE_BADGE_IDS,
];

/**
 * Подсказки бейджей без чисел — для списка со скрытыми оценками: сам бейдж
 * словесный и остаётся, а подсказка справочника называет баллы.
 */
export const CALL_VIEW_SCORELESS_HINTS: Readonly<
    Partial<Record<CallBadgeId, string>>
> = {
    progress_low: 'По итогам звонка сделка не продвинулась.',
};

/**
 * Вид разбора, когда настройки портала не прочитались: список отвечает, но
 * в безопасную сторону — без оценок и рекомендаций.
 */
export const CALL_VIEW_UNREADABLE: Readonly<CallViewSettings> = {
    ...CALL_VIEW_DEFAULTS,
    hideScores: true,
    recommendations: 'none',
};

/** Руководитель по структуре (ЦУП, ОП, группа) или суперпользователь вендора. */
export function isLeaderViewer(
    access: Pick<RequesterAccess, 'role' | 'isSuperUser'>,
): boolean {
    return (
        access.isSuperUser === true ||
        (AI_ANALYTICS_LEADER_ROLES as readonly string[]).includes(access.role)
    );
}

/**
 * Нужна ли роль зрителя, чтобы решить про рекомендации: только при
 * «только руководителям». «Всем» и «никому» роль не меняет — лишнего
 * чтения структуры отделов нет.
 */
export const viewerRoleMatters = (settings: CallViewSettings): boolean =>
    settings.recommendations === 'leaders';

/** Настройки портала и роль зрителя → вид разбора для ответа. */
export function callViewFor(
    settings: CallViewSettings,
    viewerIsLeader: boolean,
): CallView {
    const recommendationsShown =
        settings.recommendations === 'all' ||
        (settings.recommendations === 'leaders' && viewerIsLeader);
    return { ...settings, recommendationsShown };
}

/**
 * Общие бейджи, скрытые видом разбора: «Оценка срезана» и «Слабо: раздел»
 * — вместе с оценками, «Слабо: раздел» — и вместе с общим разбором.
 */
export function hiddenCallBadgeIds(
    settings: Pick<CallViewSettings, 'hideScores' | 'hideBase'>,
): ReadonlySet<string> {
    return new Set<string>([
        ...(settings.hideScores ? CALL_VIEW_SCORE_BADGE_IDS : []),
        ...(settings.hideBase ? CALL_VIEW_BASE_BADGE_IDS : []),
    ]);
}
