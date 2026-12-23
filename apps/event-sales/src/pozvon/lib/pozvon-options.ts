/**
 * Настройки режима прозвона портала (`xo_start_pozvon_*`): куда вести
 * основную, через какую стадию перезапускать робота и каких клиентов не
 * трогать.
 *
 * Прозвон — обзвон роботом автодозвона, а не человеком (gsr, Бот Манго,
 * 21.12.2026): вход сделки «ОП Основная» в стадию прозвона запускает
 * робота; дозвонился — робот сам уводит сделку в «Дозвон».
 */

/**
 * Готовый адрес стадии Битрикса, как его принимает `crm.deal.update`.
 *
 * Стадии прозвона владелец завёл на портале руками, код им сгенерировал
 * Битрикс (`C97:UC_YJOC8K`), и в канон стадий portal-lib они не входят —
 * найти их по нашему коду, как «Холодные», нельзя. Поэтому адрес приходит
 * из настройки портала и берётся как есть (ai/rules/pbx-typing.md: magic
 * string живёт в настройке, а не в коде).
 */
export interface PozvonStageTarget {
    /** `CATEGORY_ID` сделки. */
    categoryId: string;
    /** `STAGE_ID` сделки: «C97:UC_YJOC8K» или «NEW» у общей воронки. */
    stageId: string;
}

/** Настройки режима прозвона, прочитанные с портала. */
export interface PozvonOptions {
    /** Стадия запуска автодозвона; null — режим на портале выключен. */
    stage: PozvonStageTarget | null;
    /** Промежуточная стадия перезапуска; null — перезапуск не работает. */
    restartStage: PozvonStageTarget | null;
    /** Стадии, сделки которых прозвон не трогает вовсе. */
    skipStages: ReadonlySet<string>;
}

/** Прозвон выключен: ни стадии запуска, ни стадии перезапуска. */
export const POZVON_DEFAULT_OPTIONS: PozvonOptions = {
    stage: null,
    restartStage: null,
    skipStages: new Set(),
};

/** Разделитель воронки и стадии в `STAGE_ID` Битрикса: `C97:UC_YJOC8K`. */
const CATEGORY_PREFIX = /^C(\d+):/;
const STAGE_CODE = /^[A-Za-z0-9_]+$/;

/**
 * Адрес стадии из настройки портала (`C97:UC_YJOC8K`) → воронка + стадия.
 *
 * Воронку берём ИЗ САМОГО адреса, а не из слепка: настройка может указывать
 * на воронку, которой у нас нет в каноне, и подставить туда «ОП Основную»
 * значило бы увести сделку не в ту воронку молча. Общая воронка (0) пишется
 * без префикса.
 *
 * null — настройка пуста или значение не похоже на адрес стадии.
 */
export const parseStageTarget = (
    raw: string | null | undefined,
): PozvonStageTarget | null => {
    const value = String(raw ?? '').trim();
    if (!value) return null;
    const match = CATEGORY_PREFIX.exec(value);
    if (!match) {
        // Стадия общей воронки: «NEW», «PREPAYMENT_INVOICE».
        return STAGE_CODE.test(value)
            ? { categoryId: '0', stageId: value }
            : null;
    }
    const stageSuffix = value.slice(match[0].length);
    if (!STAGE_CODE.test(stageSuffix)) return null;
    return { categoryId: match[1], stageId: value };
};

/**
 * Стадии-исключения из настройки: «C97:UC_EEKDAI, C97:LOSE» → набор.
 * Клиента в такой стадии прозвон не трогает ни при отправке, ни при
 * перезапуске (на gsr это «Не трогать»).
 */
export const parseSkipStages = (
    raw: string | null | undefined,
): ReadonlySet<string> =>
    new Set(
        String(raw ?? '')
            .split(',')
            .map(item => item.trim())
            .filter(item => item.length > 0),
    );
