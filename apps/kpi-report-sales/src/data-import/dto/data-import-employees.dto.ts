import { ApiProperty } from '@nestjs/swagger';
import type { PortalEmployee } from '@lib/bx-department/lib/portal-employees.util';

/** Сотрудник портала — кандидат в ответственные за новые компании. */
export class DataImportEmployeeDto implements Omit<PortalEmployee, 'email'> {
    @ApiProperty({
        description:
            'Bitrix-id сотрудника — его передают в responsibleIds при запуске записи.',
        type: Number,
        example: 447,
    })
    id: number;

    @ApiProperty({
        description:
            'Фамилия и имя из профиля Битрикса; без имени — «Сотрудник {id}».',
        type: String,
        example: 'Петрова Анна',
    })
    name: string;

    @ApiProperty({
        description: 'Должность из профиля; null — не заполнена.',
        type: String,
        nullable: true,
        example: 'Менеджер по продажам',
    })
    position: string | null;

    @ApiProperty({
        description:
            'Названия отделов сотрудника по структуре портала (может быть несколько; пусто — вне структуры).',
        type: [String],
        example: ['Отдел продаж'],
    })
    departments: string[];
}

/** Ответ: активные сотрудники портала. */
export class DataImportEmployeesResponseDto {
    @ApiProperty({
        description:
            'Все активные сотрудники портала (руководители и сам пользователь — тоже; экстранет, почтовые и служебные пользователи отброшены), по алфавиту.',
        type: [DataImportEmployeeDto],
    })
    items: DataImportEmployeeDto[];
}
