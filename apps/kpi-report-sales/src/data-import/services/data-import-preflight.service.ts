import { Injectable, Logger } from '@nestjs/common';
import { ImportCompanyDraft } from '@lib/data-import';
import { PBXService } from '@lib/pbx';
import { runImportPreflight } from '../write/import-preflight';
import { DataImportSettingsResolver } from './data-import-settings.resolver';

/** Замечание, когда портал не ответил: проверка повторится перед записью. */
export const DATA_IMPORT_PREFLIGHT_UNAVAILABLE =
    'Поля портала сейчас не проверены (портал не ответил) — проверка повторится перед записью.';

/**
 * Проверка загрузки перед записью без записи: поля портала (переопределение
 * карты из настроек), шаблоны реквизитов, варианты списка — замечания
 * по-русски. В Битрикс только читает (варианты списка не добавляет).
 *
 * bitrix берётся из pbx.init внутри вызова и в this не хранится —
 * @Injectable безопасен.
 */
@Injectable()
export class DataImportPreflightService {
    private readonly logger = new Logger(DataImportPreflightService.name);

    constructor(
        private readonly pbx: PBXService,
        private readonly settings: DataImportSettingsResolver,
    ) {}

    /** Замечания preflight; портал не ответил — одно замечание об этом. */
    async warnings(
        domain: string,
        companies: readonly ImportCompanyDraft[],
    ): Promise<string[]> {
        try {
            const { bitrix, PortalModel } = await this.pbx.init(domain);
            const result = await runImportPreflight({
                bitrix,
                portal: PortalModel,
                override: await this.settings.fieldMapOverride(domain),
                companies,
                addListVariants: false,
            });
            return result.warnings;
        } catch (error) {
            this.logger.warn(
                `${domain}: preflight не выполнен: ${(error as Error).message}`,
            );
            return [DATA_IMPORT_PREFLIGHT_UNAVAILABLE];
        }
    }
}
