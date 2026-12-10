/**
 * Какие плановые показатели есть у портала: у части показателей колонка
 * факта появляется только при включённой настройке вида отчёта
 * (`requiresView`, например «Звонки по решению» — при отдельных колонках
 * звонков по решению). Скрытый показатель не отдаётся странице планов и не
 * принимается при сохранении конфига. Чистые функции.
 */
import type { ReportViewOptions } from '../../report/lib/report-view-options';
import {
    findPlanIndicator,
    PLAN_INDICATORS,
    type PlanIndicatorDef,
} from '../constants/plan-indicators.const';
import type { PlansConfigDto } from '../dto/plans-config.dto';

/** Показатель есть у портала с такими настройками вида отчёта. */
export const isPlanIndicatorVisible = (
    indicator: Pick<PlanIndicatorDef, 'requiresView'>,
    view: ReportViewOptions,
): boolean =>
    indicator.requiresView === undefined ||
    view[indicator.requiresView] === true;

/** Код показателя каталога, видимого порталу; чужой код — не виден. */
export const isPlanCodeVisible = (
    code: string,
    view: ReportViewOptions,
): boolean => {
    const indicator = findPlanIndicator(code);
    return indicator !== undefined && isPlanIndicatorVisible(indicator, view);
};

/** Показатель каталога для ответа: без служебного признака видимости. */
export type PlanIndicatorMeta = Omit<PlanIndicatorDef, 'requiresView'>;

/** Каталог показателей, видимых порталу, в порядке каталога. */
export const visiblePlanCatalog = (
    view: ReportViewOptions,
): PlanIndicatorMeta[] =>
    PLAN_INDICATORS.filter(indicator =>
        isPlanIndicatorVisible(indicator, view),
    ).map(({ code, unit, factSource, factKey, defaultName }) => ({
        code,
        unit,
        factSource,
        factKey,
        defaultName,
    }));

/** Конфиг планов без показателей, скрытых у портала. */
export const visiblePlansConfig = (
    config: PlansConfigDto,
    view: ReportViewOptions,
): PlansConfigDto => ({
    ...config,
    indicators: config.indicators.filter(item =>
        isPlanCodeVisible(item.code, view),
    ),
});
