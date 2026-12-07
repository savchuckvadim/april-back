import {
    PORTAL_ANALYSIS_RULE,
    type PortalAnalysisRuleCode,
} from '../../../store/ai-settings/portal-analysis-rules.types';
import {
    CALL_REPORT_CALL_TYPE_CODES,
    type CallReportCallTypeCode,
} from './pbx-aicall-smart.type';

/**
 * Правило разбора портала «контекст работы с клиентом» (код client_story,
 * 07.12.2026; случай garantservisvoronezh 30.11.2026: звонок по ХО-сделке
 * назван «Презентацией», хотя менеджер в «ОП История» уже отметил его как
 * первый холодный разговор без показа). При правиле в паспорт звонка идут
 * запись менеджера об этом звонке, хронология по связке сделок, был ли
 * раньше показ и прошлые звонки всей связки — в определение типа и в
 * глубокий разбор.
 */

/** Нерелевантный разговор — единственный тип без блока правила. */
const CLIENT_STORY_EXCLUDED_CALL_TYPE: CallReportCallTypeCode = 'irrelevant';

/** Типы звонков, задание которых получает блок правила: все, кроме нерелевантного. */
export const CALL_REPORT_CLIENT_STORY_CALL_TYPES: readonly CallReportCallTypeCode[] =
    CALL_REPORT_CALL_TYPE_CODES.filter(
        code => code !== CLIENT_STORY_EXCLUDED_CALL_TYPE,
    );

/** Правило включено в наборе правил портала. */
export const isClientStoryEnabled = (
    rules: readonly PortalAnalysisRuleCode[] | null | undefined,
): boolean => (rules ?? []).includes(PORTAL_ANALYSIS_RULE.clientStory);
