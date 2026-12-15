import { isCallBadgeId } from '@lib/sales-ai-analytics';
import {
    isReportViewTabCode,
    keepCommonReportTabVisible,
    resolveCallViewSettings,
    type ReportViewTabCode,
} from '@lib/portal-lib/store/app-settings';
import { isLeaderViewer } from '../ai-analytics/call-view/call-view.util';
import {
    breakdownsSettingsPatch,
    breakdownsViewFromSettings,
} from './portal-view-breakdowns.util';
import type { RequesterAccess } from '../ai-analytics/domain/access/requester-access.service';
import {
    PORTAL_VIEW_BADGE_ID_PATTERN,
    PORTAL_VIEW_FIELD_LABELS,
    PORTAL_VIEW_LIMITS,
    PORTAL_VIEW_METHODOLOGY_PREFIX,
} from './portal-view.const';
import type {
    PortalViewChanges,
    PortalViewSettingValues,
    PortalViewSettingsPatch,
    PortalViewStamp,
    PortalViewState,
} from './portal-view.types';
import { callViewSettingsPatch } from './portal-view-call-view.util';
import { joinCsvList, parseCsvList, uniqueList } from './portal-view-csv.util';
import {
    labelsSettingsPatch,
    labelsViewFromSettings,
} from './portal-view-labels.util';
import {
    tableViewFromSettings,
    tableViewSettingsPatch,
} from './portal-view-table.util';

// Списки через запятую живут в portal-view-csv.util; отсюда — прежний
// публичный путь для соседей и тестов.
export { joinCsvList, parseCsvList, uniqueList };

/** Приставка «m:» — бейдж пункта методики, а не общий. */
export function isMethodologyBadgeId(id: string): boolean {
    return id.startsWith(PORTAL_VIEW_METHODOLOGY_PREFIX);
}

/** Идентификатор бейджа пункта методики по коду пункта. */
export function methodologyBadgeId(pointCode: string): string {
    return `${PORTAL_VIEW_METHODOLOGY_PREFIX}${pointCode}`;
}

/**
 * Годится ли строка как идентификатор основного бейджа: формат и длина
 * по правилам запроса, общий бейдж — ещё и из справочника. Пункт
 * методики («m:…») проверяется только по формату: методика портала может
 * смениться, а выбранный пункт — исчезнуть.
 */
export function isKnownBadgeId(id: string): boolean {
    if (id.length > PORTAL_VIEW_LIMITS.badgeIdLength) return false;
    if (!PORTAL_VIEW_BADGE_ID_PATTERN.test(id)) return false;
    return isMethodologyBadgeId(id) || isCallBadgeId(id);
}

/** Общие идентификаторы (без «m:»), которых нет в справочнике бейджей. */
export function unknownGeneralBadgeIds(ids: readonly string[]): string[] {
    return ids.filter(id => !isMethodologyBadgeId(id) && !isCallBadgeId(id));
}

/** Список вкладок: только известные коды, без дублей, порядок сохраняется. */
export function normalizeTabsHidden(
    items: readonly string[],
): ReportViewTabCode[] {
    return uniqueList(items).filter(isReportViewTabCode);
}

/**
 * Скрытые вкладки из строки настройки: только известные коды, без дублей.
 * Настройку можно поправить и в админке, поэтому здесь же страховка: если
 * скрыты все вкладки, которые видят все сотрудники, «Все» остаётся видимой.
 */
export function parseTabsHidden(raw: unknown): ReportViewTabCode[] {
    return keepCommonReportTabVisible(normalizeTabsHidden(parseCsvList(raw)));
}

/** Основные бейджи из строки настройки: известные идентификаторы по порядку. */
export function parseBadgesMain(raw: unknown): string[] {
    return parseCsvList(raw)
        .filter(isKnownBadgeId)
        .slice(0, PORTAL_VIEW_LIMITS.badges);
}

/**
 * Основные бейджи для списка разборов набором; null — портал не выбирал
 * (список пуст), действует набор по умолчанию.
 */
export function badgesMainSetOf(
    badgesMain: readonly string[],
): ReadonlySet<string> | null {
    return badgesMain.length > 0 ? new Set(badgesMain) : null;
}

/** Строка настройки → непустой текст либо null. */
function textOrNull(raw: unknown): string | null {
    return typeof raw === 'string' && raw.trim() !== '' ? raw.trim() : null;
}

/** Строка настройки → ISO-дата либо null (пусто и нечитаемое — «не меняли»). */
function isoOrNull(raw: unknown): string | null {
    const text = textOrNull(raw);
    if (text === null) return null;
    const time = Date.parse(text);
    return Number.isNaN(time) ? null : new Date(time).toISOString();
}

/** Сохранённые ключи схемы → вид отчёта. Незаданное — значения по умолчанию. */
export function viewFromSettings(
    values: PortalViewSettingValues,
): PortalViewState {
    return {
        tabsHidden: parseTabsHidden(values.reportViewTabsHidden),
        chartsEnabled:
            typeof values.reportViewChartsEnabled === 'boolean'
                ? values.reportViewChartsEnabled
                : true,
        badgesMain: parseBadgesMain(values.reportViewBadgesMain),
        ...labelsViewFromSettings(values),
        // Состав колонок («К исполнению», звонки по решению, просрочки по
        // задачам, подколонки): только настоящее «да» включает, списки
        // очищены; незаданное и чужой тип — выключено и пусто.
        ...breakdownsViewFromSettings(values),
        // Вид таблиц по умолчанию: незаданное — как до 15.12.
        ...tableViewFromSettings(values),
        callView: resolveCallViewSettings(values),
        updatedBy: textOrNull(values.reportViewUpdatedBy),
        updatedAt: isoOrNull(values.reportViewUpdatedAt),
    };
}

/** Задано ли в запросе хоть одно поле для изменения. */
export function hasChanges(changes: PortalViewChanges): boolean {
    return changeFields(changes).length > 0;
}

/** Подписи изменяемых полей — для строки журнала. */
export function changeFields(changes: PortalViewChanges): string[] {
    return (
        Object.keys(PORTAL_VIEW_FIELD_LABELS) as (keyof PortalViewChanges)[]
    )
        .filter(field => changes[field] !== undefined)
        .map(field => PORTAL_VIEW_FIELD_LABELS[field]);
}

/**
 * Запрос сохранения → патч ключей схемы. Только переданные поля плюс
 * служебные «кто» и «когда»; пустой список пишется пустой строкой (явное
 * «ничего не скрыто» / «набор по умолчанию»).
 */
export function toSettingsPatch(
    changes: PortalViewChanges,
    stamp: PortalViewStamp,
): PortalViewSettingsPatch {
    return {
        ...(changes.tabsHidden !== undefined
            ? { reportViewTabsHidden: joinCsvList(changes.tabsHidden) }
            : {}),
        ...(changes.chartsEnabled !== undefined
            ? { reportViewChartsEnabled: changes.chartsEnabled }
            : {}),
        ...(changes.badgesMain !== undefined
            ? { reportViewBadgesMain: joinCsvList(changes.badgesMain) }
            : {}),
        ...labelsSettingsPatch(changes),
        ...(changes.dueEnabled !== undefined
            ? { reportViewDueEnabled: changes.dueEnabled }
            : {}),
        ...(changes.decisionCallsEnabled !== undefined
            ? { reportViewDecisionCalls: changes.decisionCallsEnabled }
            : {}),
        ...breakdownsSettingsPatch(changes),
        ...tableViewSettingsPatch(changes),
        ...callViewSettingsPatch(changes.callView),
        reportViewUpdatedBy: stamp.updatedBy,
        reportViewUpdatedAt: stamp.updatedAt,
    };
}

/**
 * Вправе ли пользователь менять вид отчёта: руководитель группы и выше
 * (cup, op, group) либо суперпользователь вендора. Читать может любой.
 */
export function mayEditView(
    access: Pick<RequesterAccess, 'role' | 'isSuperUser'>,
): boolean {
    return isLeaderViewer(access);
}

/** Подпись сотрудника, когда имя из Битрикса не прочитано. */
export function fallbackAuthorName(userId: string): string {
    return `Сотрудник № ${userId.trim()}`;
}

/**
 * Адрес чата поддержки из настройки: только полный http(s)-адрес, иначе
 * null (кнопки нет). Возвращается как задан, без нормализации.
 */
export function supportUrlOf(raw: string | null | undefined): string | null {
    const text = (raw ?? '').trim();
    if (text === '') return null;
    try {
        const { protocol } = new URL(text);
        return protocol === 'https:' || protocol === 'http:' ? text : null;
    } catch {
        return null;
    }
}
