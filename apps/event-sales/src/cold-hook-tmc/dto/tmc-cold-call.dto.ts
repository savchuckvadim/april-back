import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsEnum,
    IsIn,
    IsNumberString,
    IsOptional,
    IsString,
} from 'class-validator';
import { IsBxHookUserId } from '@/core/decorators/dto/bx-hook-user-id.decorator';
import {
    EnumColdCallEntityType,
    EnumColdCallForce,
} from '../../cold-hook-v2/dto/cold.dto';

/** С чего запускают обзвон ТМЦ. */
export const TMC_COLD_ENTITY_TYPES = [
    EnumColdCallEntityType.COMPANY,
    EnumColdCallEntityType.DEAL,
] as const;
export type TmcColdEntityType = (typeof TMC_COLD_ENTITY_TYPES)[number];

export class TmcColdCallQueryDto {
    @ApiProperty({
        description: 'Карточка, с которой запущен обзвон: компания или сделка.',
        example: EnumColdCallEntityType.COMPANY,
        enum: TMC_COLD_ENTITY_TYPES,
        type: String,
    })
    @IsIn(TMC_COLD_ENTITY_TYPES)
    entityType: TmcColdEntityType;

    @ApiProperty({
        description: 'Номер компании или сделки.',
        example: '7719',
        type: String,
    })
    @IsNumberString({ no_symbols: true })
    entityId: string;

    @ApiPropertyOptional({
        description:
            'Сотрудник ТМЦ, который будет звонить (user_<номер>). Не передан — ' +
            'берётся из поля «ОП ТМЦ ХО: ответственный».',
        example: 'user_611',
        type: String,
    })
    @IsOptional()
    @IsBxHookUserId()
    responsible?: string;

    @ApiPropertyOptional({
        description:
            'Кто поставил обзвон (user_<номер>). Не передан — берётся из поля ' +
            '«ОП ТМЦ ХО: постановщик», иначе это сам ответственный.',
        example: 'user_201',
        type: String,
    })
    @IsOptional()
    @IsBxHookUserId()
    created?: string;

    @ApiPropertyOptional({
        description:
            'Срок звонка по времени портала, ДД.ММ.ГГГГ ЧЧ:ММ:СС. Не передан — ' +
            'берётся из поля «ОП ТМЦ ХО: дата».',
        example: '12.01.2027 11:00:00',
        type: String,
    })
    @IsOptional()
    @IsString()
    deadline?: string;

    @ApiPropertyOptional({
        description:
            'Название обзвона. Не передано — берётся из поля «ОП ТМЦ ХО: ' +
            'название», иначе название карточки.',
        example: 'ООО Ромашка',
        type: String,
    })
    @IsOptional()
    @IsString()
    name?: string;

    @ApiPropertyOptional({
        description:
            'Клиент уже в работе у ТМЦ. Y — забрать: старая сделка ТМЦ ' +
            'закроется, поставится новая. N — не трогать. Клиента с открытой ' +
            'сделкой «ОП Основная» обзвон не берёт в любом случае. Не передан ' +
            '— берётся из поля «ОП ТМЦ ХО: с очищением», иначе N.',
        example: EnumColdCallForce.N,
        enum: EnumColdCallForce,
        type: String,
    })
    @IsOptional()
    @IsEnum(EnumColdCallForce)
    force?: EnumColdCallForce;
}

export class TmcColdCallResponseDto {
    @ApiProperty({
        description:
            'Запуск принят. Сделка и задача появятся после обработки очереди.',
        example: true,
        type: Boolean,
    })
    accepted: boolean;

    @ApiProperty({
        description: 'Портал, на котором ставится обзвон.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Номер запуска — по нему итог ищут в журнале.',
        example: '0b6f0a56-6c9a-4a1e-9d5f-0c4f7f1f2a10',
        type: String,
    })
    launchId: string;
}
