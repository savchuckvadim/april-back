import { Logger } from '@nestjs/common';
import {
    EnumPortalAppCode,
    PortalAppSettingsService,
    toXoStartBusyDuplicateTask,
    XO_START_BASE_DEAL_TITLE_MODE,
} from '@lib/portal-lib/store/app-settings';
import { getErrorDetails } from '@/shared';
import {
    COLD_BUSY_CLIENT_DEFAULT_OPTIONS,
    ColdBusyClientOptions,
} from './cold-busy-client.step';
import {
    COLD_POZVON_DEFAULT_OPTIONS,
    ColdPozvonOptions,
    parseBaseStageTarget,
    parseSkipStages,
} from '../../lib/cold-pozvon';

/**
 * Настройки портала, которые читает окно холодного старта (группа
 * `xo_start`). Каждая — со своим дефолтом на случай, если настройки не
 * прочитались: работа важнее настройки, окно не должно падать из-за Redis.
 *
 * Не `@Injectable`: создаётся обработчиком из его `PortalAppSettingsService`
 * — вынесено из обработчика, чтобы тот не рос (CLAUDE.md, ≤300 строк).
 */
export class ColdStartSettingsReader {
    private readonly logger = new Logger(ColdStartSettingsReader.name);

    constructor(private readonly appSettings: PortalAppSettingsService) {}

    /**
     * Как назвать новую основную сделку (`xo_start_base_deal_title`).
     * Портал выключил названия совсем (`base_deal_title_assign`) — Битрикс,
     * что бы ни стояло в настройке запуска ХО. Настройки не прочитались —
     * работа важнее названия: как раньше, сделку назовёт Битрикс.
     */
    async baseDealTitleMode(domain: string): Promise<string> {
        try {
            const settings = await this.resolve(domain);
            if (settings.baseDealTitleAssign === false) {
                return XO_START_BASE_DEAL_TITLE_MODE.default;
            }
            return settings.xoStartBaseDealTitle;
        } catch (error) {
            this.logger.warn(
                `[v2] настройки запуска ХО не прочитаны — название новой основной ставит Битрикс (${getErrorDetails(error).message})`,
                { domain },
            );
            return XO_START_BASE_DEAL_TITLE_MODE.default;
        }
    }

    /**
     * Компания и контакты переходят к ответственному обзвона
     * (`xo_start_company_follows_responsible`, по умолчанию да). Настройки
     * не прочитались — как по умолчанию.
     */
    async companyFollowsResponsible(domain: string): Promise<boolean> {
        try {
            const settings = await this.resolve(domain);
            return settings.xoStartCompanyFollowsResponsible !== false;
        } catch (error) {
            this.logger.warn(
                `[v2] настройки запуска ХО не прочитаны — компания и контакты переходят к ответственному обзвона, как по умолчанию (${getErrorDetails(error).message})`,
                { domain },
            );
            return true;
        }
    }

    /**
     * Настройки режима «клиент в работе → поставить работающему»
     * (`xo_start_busy_*`). Не прочитались — дефолты схемы: вторую задачу
     * ХО не ставить, основную в «Холодные» не возвращать.
     */
    async busyClientOptions(domain: string): Promise<ColdBusyClientOptions> {
        try {
            const settings = await this.resolve(domain);
            return {
                duplicateTask: toXoStartBusyDuplicateTask(
                    settings.xoStartBusyDuplicateTask,
                ),
                resetBaseStage: settings.xoStartBusyResetBaseStage === true,
            };
        } catch (error) {
            this.logger.warn(
                `[v2] настройки запуска ХО не прочитаны — режим «клиент в работе» по умолчанию (${getErrorDetails(error).message})`,
                { domain },
            );
            return COLD_BUSY_CLIENT_DEFAULT_OPTIONS;
        }
    }

    /**
     * Настройки режима прозвона (`xo_start_pozvon_*`): куда вести основную,
     * через какую стадию перезапускать робота и каких клиентов не трогать.
     *
     * Стадии приходят готовыми адресами Битрикса (`C97:UC_YJOC8K`): их коды
     * сгенерированы на портале и в каноне portal-lib их нет. Стадия запуска
     * не задана — режим прозвона на портале выключен (`stage: null`), и
     * ручка прозвона ничего не делает. Настройки не прочитались — тоже
     * выключен: молча звонить клиентам «куда-нибудь» нельзя.
     */
    async pozvonOptions(domain: string): Promise<ColdPozvonOptions> {
        try {
            const settings = await this.resolve(domain);
            return {
                stage: parseBaseStageTarget(settings.xoStartPozvonStage),
                restartStage: parseBaseStageTarget(
                    settings.xoStartPozvonRestartStage,
                ),
                skipStages: parseSkipStages(settings.xoStartPozvonSkipStages),
            };
        } catch (error) {
            this.logger.warn(
                `[v2] настройки прозвона не прочитаны — режим выключен (${getErrorDetails(error).message})`,
                { domain },
            );
            return COLD_POZVON_DEFAULT_OPTIONS;
        }
    }

    /**
     * «ОП Текущая история работы» в формате старого приложения
     * (`with_op_history_legacy`): там холодный обзвон поле не трогал.
     * Настройки не прочитались — пишем, как в новом формате.
     */
    async opHistoryLegacy(domain: string): Promise<boolean> {
        try {
            const settings = await this.resolve(domain);
            return Boolean(settings.withOpHistoryLegacy);
        } catch {
            return false;
        }
    }

    private resolve(domain: string) {
        return this.appSettings.resolve(domain, EnumPortalAppCode.eventSales);
    }
}
