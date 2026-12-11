import { Injectable, Logger } from '@nestjs/common';
import { TimedCache } from '@lib/shared/lib/utils';
import { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';
import type { PortalAnalysisRuleCode } from '@lib/portal-lib/store/ai-settings/portal-analysis-rules.types';

/** Сколько живёт прочитанный набор правил портала, мс: показ не читает базу на каждый запрос. */
export const ANALYSIS_RULES_TTL_MS = 60_000;

/** Сколько порталов держится в памяти процесса. */
export const ANALYSIS_RULES_MAX_ENTRIES = 200;

/** Правил у портала нет — показ как на портале без правил. */
const NO_RULES: readonly PortalAnalysisRuleCode[] = [];

/**
 * Включённые правила разбора портала (`analysisRules` настроек AI портала)
 * для показа: как назвать и к какому типу отнести сохранённый звонок.
 * Правила те же, что у конвейера разбора в event-sales; здесь они только
 * читаются.
 *
 * Набор держится в памяти процесса ANALYSIS_RULES_TTL_MS на домен. Настройки
 * не прочитались — правил нет (показ прежний), в журнале строка warn; такой
 * ответ в память не кладётся, следующий запрос читает заново. Состояния на
 * запрос и инстанса Битрикса в сервисе нет.
 */
@Injectable()
export class AnalysisRulesLoader {
    private readonly logger = new Logger(AnalysisRulesLoader.name);
    private readonly cache = new TimedCache<readonly PortalAnalysisRuleCode[]>(
        ANALYSIS_RULES_TTL_MS,
        Date.now,
        ANALYSIS_RULES_MAX_ENTRIES,
    );

    constructor(private readonly settings: PortalAiSettingsService) {}

    /** Правила разбора портала; не заданы или не прочитались — пустой набор. */
    async forDomain(
        domain: string,
    ): Promise<readonly PortalAnalysisRuleCode[]> {
        const rules = await this.cache.get(domain, () => this.read(domain));
        return rules ?? NO_RULES;
    }

    /** undefined — чтение упало: ответ не запоминается. */
    private async read(
        domain: string,
    ): Promise<readonly PortalAnalysisRuleCode[] | undefined> {
        try {
            const record = await this.settings.getByDomain(domain);
            return record?.analysisRules ?? NO_RULES;
        } catch (error) {
            this.logger.warn(
                `Правила разбора портала ${domain} не прочитаны — показ без правил: ${(error as Error).message}`,
            );
            return undefined;
        }
    }
}
