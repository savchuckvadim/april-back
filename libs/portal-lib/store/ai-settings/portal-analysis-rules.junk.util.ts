import type { Logger } from '@nestjs/common';
import { isPortalAnalysisRuleCode } from './portal-analysis-rules.types';

/**
 * Мусор в настройке правил разбора портала (`analysisRules` в JSON
 * настроек AI): не список или незнакомый код. При чтении такое молча
 * отбрасывается (toAnalysisRules) — здесь строка в журнал, чтобы мусор было
 * видно. Без содержимого значения: только домен.
 */

/** Домены, о мусоре в правилах которых уже сказано, — раз на процесс. */
const warnedDomains = new Set<string>();

/** В JSON настроек под `analysisRules` — не список или незнакомый код; не задано — не мусор. */
export function hasAnalysisRulesJunk(settings: unknown): boolean {
    if (
        settings === null ||
        typeof settings !== 'object' ||
        Array.isArray(settings) ||
        !('analysisRules' in settings)
    ) {
        return false;
    }
    const value: unknown = settings.analysisRules;
    if (value === undefined || value === null) return false;
    if (!Array.isArray(value)) return true;
    const items: readonly unknown[] = value;
    return items.some(item => !isPortalAnalysisRuleCode(item));
}

/** Строка в журнал о мусоре в правилах разбора портала — раз на домен. */
export function warnAnalysisRulesJunk(
    domain: string,
    settings: unknown,
    logger: Pick<Logger, 'warn'>,
): void {
    if (warnedDomains.has(domain) || !hasAnalysisRulesJunk(settings)) return;
    warnedDomains.add(domain);
    logger.warn(
        `Правила разбора портала ${domain}: в настройках не список или незнакомый код — отброшено при чтении`,
    );
}
