import { Injectable, NotFoundException } from '@nestjs/common';
import { DataImportPreflightResponseDto } from '../dto/data-import-list.dto';
import { DataImportPreflightService } from '../services/data-import-preflight.service';
import { DataImportSessionStore } from '../session/data-import-session.store';
import {
    DATA_IMPORT_ANALYSIS_EXPIRED,
    DataImportStatusUseCase,
} from './data-import-status.use-case';

/**
 * Проверка загрузки до запуска записи: что пропустится (колонки без поля на
 * портале, нет шаблонов реквизитов, варианты списка). Ничего не ставит в
 * очередь и в Битрикс не пишет — только читает поля портала.
 */
@Injectable()
export class DataImportPreflightUseCase {
    constructor(
        private readonly store: DataImportSessionStore,
        private readonly status: DataImportStatusUseCase,
        private readonly preflight: DataImportPreflightService,
    ) {}

    async execute(
        domain: string,
        importId: string,
    ): Promise<DataImportPreflightResponseDto> {
        await this.status.requireSession(domain, importId);
        const analysis = await this.store.getAnalysis(domain, importId);
        if (!analysis)
            throw new NotFoundException(DATA_IMPORT_ANALYSIS_EXPIRED);
        return {
            warnings: await this.preflight.warnings(domain, analysis.companies),
        };
    }
}
