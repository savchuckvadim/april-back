import { Injectable } from '@nestjs/common';
import { PBXService } from '@lib/pbx';
import { DuplicateEntityType } from '../type/duplicate.type';
import { SignalFieldMapService } from '../services/signal-field-map.service';
import {
    BulkDuplicateQuery,
    BulkDuplicateResult,
    BulkDuplicateRunOptions,
} from './bulk-duplicate.types';
import { BulkDuplicateSearch } from './bulk-duplicate.search';

export interface BulkDuplicateSearchOptions extends BulkDuplicateRunOptions {
    /**
     * Старые поля ИНН компании из настройки портала `inn_legacy_fields_company`
     * (библиотека дублей не зависит от pbx-inn — имена разбирает вызывающий).
     */
    legacyCompanyInnFields?: readonly string[];
}

/**
 * Массовая проверка дублей для импорта базы клиентов.
 *
 * Bitrix-инстанс берётся внутри метода (`pbx.init`), поля ИНН компании —
 * из карты полей-сигналов портала (шаблон, PortalDB, эвристика по живым
 * UF-полям, ручные переопределения) плюс старые поля из настройки.
 */
@Injectable()
export class BulkDuplicateSearchService {
    constructor(
        private readonly pbx: PBXService,
        private readonly fieldMap: SignalFieldMapService,
    ) {}

    async search(
        domain: string,
        queries: readonly BulkDuplicateQuery[],
        options: BulkDuplicateSearchOptions,
    ): Promise<BulkDuplicateResult> {
        const { bitrix } = await this.pbx.init(domain);
        const companyInnFields = await this.companyInnFields(
            domain,
            options.legacyCompanyInnFields ?? [],
        );
        return new BulkDuplicateSearch(bitrix, options).run(
            queries,
            companyInnFields,
        );
    }

    /** Поля ИНН компании: карта сигналов + старые поля портала, без повторов. */
    async companyInnFields(
        domain: string,
        legacy: readonly string[],
    ): Promise<string[]> {
        const mapped = await this.fieldMap.getInnEntityFields(
            domain,
            DuplicateEntityType.COMPANY,
        );
        return [...new Set([...mapped.map(f => f.fieldName), ...legacy])];
    }
}
