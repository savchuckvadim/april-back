/**
 * Что зеркало пишет в поля пользователя: месячный план ПО НОРМАМ (без
 * долей дня и правок) целым числом в периоде задания плана — только
 * активным сотрудникам, только показатели с нормой и только там, где
 * поле отличается. Чистая функция.
 */
import type { PlanIndicatorSetting } from '../../constants/plan-indicators.const';
import type { PlanTargetSaveItemDto } from '../../dto/plan-targets.dto';
import type { PlanPeriodResult } from './plan-days.types';
import { mirrorFieldValue, periodTypeOf } from './plan-legacy.util';

/** Поля сотрудника, прочитанные перед записью. */
export interface PlanMirrorFields {
    userId: number;
    active: boolean;
    values: readonly { code: string; value: number | null }[];
}

export function mirrorWrites(
    monthPlans: PlanPeriodResult,
    fields: readonly PlanMirrorFields[],
    config: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
): PlanTargetSaveItemDto[] {
    const byUser = new Map(fields.map(user => [user.userId, user]));
    return monthPlans.users.flatMap(user => {
        const current = byUser.get(user.userId);
        // Не найден в Битриксе или уволен — поле не трогаем.
        if (!current?.active) return [];
        return user.values.flatMap(item => {
            if (item.plan === null) return [];
            const value = mirrorFieldValue(
                item.plan,
                periodTypeOf(config, item.code),
            );
            const now =
                current.values.find(field => field.code === item.code)?.value ??
                null;
            return now === value
                ? []
                : [{ userId: user.userId, code: item.code, value }];
        });
    });
}

/**
 * Показатели, у которых в конфиге сменился период задания плана: значение
 * поля зависит от периода (месяц × 1 / 3 / 12) — зеркало их переписывает.
 */
export function changedPeriodCodes(
    before: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
    after: readonly Pick<PlanIndicatorSetting, 'code' | 'periodType'>[],
): PlanIndicatorSetting['code'][] {
    return after
        .filter(
            item =>
                periodTypeOf(before, item.code) !==
                periodTypeOf(after, item.code),
        )
        .map(item => item.code);
}
