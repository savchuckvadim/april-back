import { Injectable } from '@nestjs/common';
import { PortalEmployeesService } from '@lib/bx-department/services/portal-employees.service';
import { DataImportEmployeesResponseDto } from '../dto/data-import-employees.dto';

/**
 * Кандидаты в ответственные за новые компании: все активные сотрудники
 * портала (user.get ACTIVE, все страницы), не только отделы продаж —
 * владелец выбирает и руководителей, и себя. Кэш 10 минут — общий с
 * выбором сотрудников в настройках портала (PortalEmployeesService).
 */
@Injectable()
export class DataImportEmployeesUseCase {
    constructor(private readonly employees: PortalEmployeesService) {}

    async execute(domain: string): Promise<DataImportEmployeesResponseDto> {
        return { items: await this.employees.list(domain.toLowerCase()) };
    }
}
