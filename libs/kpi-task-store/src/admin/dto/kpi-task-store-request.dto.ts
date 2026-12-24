import { ApiProperty } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsIn, IsNotEmpty, IsString } from 'class-validator';
import {
    KPI_TASK_STORE_RELOAD_SCOPE,
    KPI_TASK_STORE_RELOAD_SCOPES,
    type KpiTaskStoreReloadScope,
} from '../../constants/kpi-task-store-jobs.const';
import type { KpiTaskStoreReloadInput } from '../../services/kpi-task-store-jobs.service';

const trimLower = ({ value }: { value: unknown }): unknown =>
    typeof value === 'string' ? value.trim().toLowerCase() : value;

/** Портал — вход ручки состояния хранилища задач (query). */
export class KpiTaskStoreDomainDto {
    @ApiProperty({
        description:
            'Домен портала Bitrix24, чьё хранилище задач группы обзвона ' +
            'смотрим или перечитываем.',
        example: 'april-garant.bitrix24.ru',
        type: String,
    })
    @Transform(trimLower)
    @IsString()
    @IsNotEmpty({ message: 'domain обязателен' })
    domain: string;
}

/** Тело ручки перечитки: портал и что перечитать. */
export class KpiTaskStoreReloadDto
    extends KpiTaskStoreDomainDto
    implements KpiTaskStoreReloadInput
{
    @ApiProperty({
        description:
            'Что перечитать: full — все задачи группы обзвона заново ' +
            '(строки, которых в Битриксе больше нет или которые ушли в ' +
            'другую группу, удаляются после удачного прохода; на большом ' +
            'портале — сотни запросов, лучше в тихое время); open — только ' +
            'открытые задачи группы (пропавшие открытые дочитываются по id).',
        example: KPI_TASK_STORE_RELOAD_SCOPE.full,
        type: String,
        enum: KPI_TASK_STORE_RELOAD_SCOPES,
    })
    @IsString()
    @IsIn([...KPI_TASK_STORE_RELOAD_SCOPES], {
        message: `scope: ожидается ${KPI_TASK_STORE_RELOAD_SCOPES.join(' или ')}`,
    })
    scope: KpiTaskStoreReloadScope;
}
