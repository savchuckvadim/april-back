import { Injectable, Logger } from '@nestjs/common';
import {
    IMPORT_FIELD_TARGET_LABEL,
    ImportFieldReportRow,
    ImportFieldTarget,
    importOwnFieldToInstallField,
    importTargetOwnField,
} from '@lib/data-import';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import { PbxCompanyInstallFieldUseCase } from '@app/pbx-install/company/use-cases/pbx-company-install-field.use-case';
import { DataImportFieldsReportService } from './data-import-fields-report.service';

/** Итог установки нашего поля колонки. */
export interface DataImportFieldInstallResult {
    /** false — поле уже стояло, на портале ничего не менялось. */
    changed: boolean;
    fieldName: string;
    row: ImportFieldReportRow;
}

/**
 * Ставит на портал НАШЕ поле компании одной колонки импорта штатным
 * установщиком pbx-install (поле в Битрикс + зеркало в bitrixfields + сброс
 * слепка портала, после чего импорт находит поле по коду). Идемпотентно:
 * поле уже стоит и есть в модели портала — ничего не делает. Поле с тем же
 * именем другого типа не трогает (тип UF-поля Битрикс не меняет).
 */
@Injectable()
export class DataImportFieldInstallService {
    private readonly logger = new Logger(DataImportFieldInstallService.name);

    constructor(
        private readonly report: DataImportFieldsReportService,
        private readonly installer: PbxCompanyInstallFieldUseCase,
    ) {}

    async install(
        domain: string,
        target: ImportFieldTarget,
    ): Promise<DataImportFieldInstallResult> {
        const label = IMPORT_FIELD_TARGET_LABEL[target];
        const own = importTargetOwnField(target);
        if (!own) {
            throw new UserInputException(
                `У колонки «${label}» нет своего поля — сопоставьте её с полем портала.`,
                { column: target },
            );
        }
        const before = await this.report.context(domain);
        const row = this.report.row(target, before.portal, before.override);
        if (row.ownField?.installed) {
            return { changed: false, fieldName: row.ownField.fieldName, row };
        }
        if (!row.canInstall) {
            throw new UserInputException(
                row.problem ?? `Наше поле колонки «${label}» поставить нельзя.`,
                { column: target },
            );
        }

        await this.installer.installCompanyFields({
            domain,
            fields: [importOwnFieldToInstallField(own)],
        });
        this.logger.log(
            `${domain}: колонка ${target} — установлено наше поле ${own.fieldName} (${own.code})`,
        );

        // Установщик сбросил слепок в Redis; модель этого процесса — тоже
        // заново, чтобы статус сразу стал «стоит наше поле». Прочие
        // приложения (kpi-sales) увидят поле, когда истечёт их копия в
        // памяти (до минуты).
        const after = await this.report.context(domain, true);
        return {
            changed: true,
            fieldName: own.fieldName,
            row: this.report.row(target, after.portal, after.override),
        };
    }
}
