import { Injectable } from '@nestjs/common';
import { PortalEmployeesService } from '@lib/bx-department/services/portal-employees.service';
import { DataImportEmployeesResponseDto } from '../dto/data-import-employees.dto';

/**
 * Кандидаты в ответственные за новые компании: все активные сотрудники
 * портала (user.get ACTIVE, все страницы), не только отделы продаж —
 * владелец выбирает и руководителей, и себя. Кэш 10 минут — общий с
 * выбором сотрудников в настройках портала (PortalEmployeesService). Поля
 * отбираются явно: email сотрудника нужен только админке.
 */
@Injectable()
export class DataImportEmployeesUseCase {
    constructor(private readonly employees: PortalEmployeesService) {}

    async execute(domain: string): Promise<DataImportEmployeesResponseDto> {
        const employees = await this.employees.list(domain.toLowerCase());
        return {
            items: employees.map(({ id, name, position, departments }) => ({
                id,
                name,
                position,
                departments,
            })),
        };
    }
}
