import type {
    CallViewSettingKey,
    CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import { isGiven } from './portal-view-labels.util';
import type { PortalViewSettingsPatch } from './portal-view.types';

/**
 * Вид разбора звонка на странице «Настройки отчёта»: запрос сохранения →
 * изменения и патч ключей `call_view_*`. Разбор сохранённого с
 * дефолтами — resolveCallViewSettings (portal-lib). Чистые функции.
 */

/** Поля вида разбора из тела запроса: null — «не менять», как и отсутствие. */
export type CallViewChangesInput = {
    [K in keyof CallViewSettings]?: CallViewSettings[K] | null;
};

type CallViewSettingsPatch = Pick<PortalViewSettingsPatch, CallViewSettingKey>;

/**
 * Изменения вида разбора: только переданные поля. Ничего не передано
 * (нет объекта, пустой объект, одни null) — undefined, то есть «не менять».
 */
export function callViewChanges(
    input: CallViewChangesInput | null | undefined,
): Partial<CallViewSettings> | undefined {
    if (!isGiven(input)) return undefined;
    const changes: Partial<CallViewSettings> = {
        ...(isGiven(input.mode) ? { mode: input.mode } : {}),
        ...(isGiven(input.hideScores) ? { hideScores: input.hideScores } : {}),
        ...(isGiven(input.hideBase) ? { hideBase: input.hideBase } : {}),
        ...(isGiven(input.hideChecklists)
            ? { hideChecklists: input.hideChecklists }
            : {}),
        ...(isGiven(input.recommendations)
            ? { recommendations: input.recommendations }
            : {}),
        ...(isGiven(input.summaryNumber)
            ? { summaryNumber: input.summaryNumber }
            : {}),
    };
    return Object.keys(changes).length > 0 ? changes : undefined;
}

/** Изменения вида разбора → патч ключей схемы: только переданные поля. */
export function callViewSettingsPatch(
    changes: Partial<CallViewSettings> | undefined,
): CallViewSettingsPatch {
    if (changes === undefined) return {};
    return {
        ...(changes.mode === undefined ? {} : { callViewMode: changes.mode }),
        ...(changes.hideScores === undefined
            ? {}
            : { callViewHideScores: changes.hideScores }),
        ...(changes.hideBase === undefined
            ? {}
            : { callViewHideBase: changes.hideBase }),
        ...(changes.hideChecklists === undefined
            ? {}
            : { callViewHideChecklists: changes.hideChecklists }),
        ...(changes.recommendations === undefined
            ? {}
            : { callViewRecommendations: changes.recommendations }),
        ...(changes.summaryNumber === undefined
            ? {}
            : { callViewSummaryNumber: changes.summaryNumber }),
    };
}
