/**
 * Одна норма для всех с исключениями (norms/apply-common): тексты
 * человеку — по-русски, без кодов.
 */
import { PLAN_PERIMETER_NAMED_USERS_MAX } from './plan-days.const';

/** День YYYY-MM-DD → «01.12.2026» для текстов человеку. */
export const formatPlanDayText = (day: string): string => {
    const [year, month, date] = day.split('-');
    return year && month && date ? `${date}.${month}.${year}` : day;
};

/**
 * Часть сотрудников из «оставить исключением» на дату общей нормы не имеет
 * своей действующей личной нормы, начавшейся раньше, — оставлять нечего
 * (форма открыта давно, нормы с тех пор поменялись). Номера — первые 10 и
 * «и ещё N». Ничего не добавлено.
 */
export const planKeepNotReplacedMessage = (
    userIds: readonly number[],
    validFrom: string,
): string => {
    const named = userIds.slice(0, PLAN_PERIMETER_NAMED_USERS_MAX).join(', ');
    const rest = userIds.length - PLAN_PERIMETER_NAMED_USERS_MAX;
    const more = rest > 0 ? ` и ещё ${rest}` : '';
    return (
        `У сотрудников с номерами в Битриксе ${named}${more} на ` +
        `${formatPlanDayText(validFrom)} нет своей личной нормы, которую ` +
        'заменила бы общая, — оставлять исключением нечего. Нормы могли ' +
        'измениться: откройте форму заново. Норма не добавлена.'
    );
};
