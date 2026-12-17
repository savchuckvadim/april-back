/**
 * Одна норма для всех с исключениями (norms/apply-common): пределы и
 * тексты человеку — по-русски, без кодов.
 */
import { PLAN_PERIMETER_NAMED_USERS_MAX } from './plan-days.const';

/**
 * Версий в списках из предпросмотра (expectedReplacedIds,
 * expectedStaysIds, deleteFutureIds) — не больше: по одной заменяемой на
 * сотрудника и несколько своих будущих у каждого.
 */
export const PLAN_COMMON_NORM_IDS_MAX = 5_000;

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

/**
 * Пока человек смотрел предпросмотр, нормы изменились: кого общая заменит
 * или у кого останется своя норма — уже не то, что он видел (появилась
 * или удалена личная норма, сменилось значение). Ничего не записано.
 */
export const PLAN_COMMON_NORM_STALE_MESSAGE =
    'Нормы изменились, пока вы смотрели предпросмотр, — откройте «Одну ' +
    'норму для всех» ещё раз. Ничего не изменено.';

/**
 * В «удалить» попала версия, которую удалить нельзя: уже началась или её
 * нет среди личных норм, которые остаются после общей. Ничего не записано.
 */
export const PLAN_COMMON_NORM_DELETE_NOT_FUTURE_MESSAGE =
    'Удалить можно только будущую личную норму из списка «Останутся своими ' +
    'нормами» — эта уже началась или её там нет. Откройте «Одну норму для ' +
    'всех» ещё раз. Ничего не изменено.';
