import { IsBxHookUserId } from '@/core/decorators/dto/bx-hook-user-id.decorator';
import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Transform } from 'class-transformer';
import { IsEnum, IsIn, IsOptional, IsString } from 'class-validator';
import {
    XO_BUSY_MODES,
    XoBusyMode,
} from '@lib/portal-lib/pbx/pbx-lead-request/type/pbx-xo-event.enum';

export enum EnumColdCallEntityType {
    COMPANY = 'company',
    CONTACT = 'contact',
    DEAL = 'deal',
    LEAD = 'lead',
}
export enum EnumColdCallIsTmc {
    Y = 'Y',
    N = 'N',
}

/**
 * Режим холодного старта по занятому клиенту (v2, 02.09.2026).
 *
 * У клиента может быть открытая основная сделка ОП другого сотрудника —
 * «клиент уже в работе». Флаг решает, отбираем ли мы его:
 *  - `Y` — забрать: закрыть всю открытую работу клиента (сделки ОП, задачи,
 *    презентации, ЗПР, даты планов) и завести новую холодную на
 *    `responsible`; так ведёт себя v1 всегда;
 *  - `N` — не отбирать: если у клиента есть открытая основная сделка
 *    ДРУГОГО сотрудника, новая работа не создаётся, чужая не трогается,
 *    закрываются только входная сделка и её связи; иначе — полный старт.
 * Дефолт — `N`: чужую работу молча не отбираем (решение владельца).
 */
export enum EnumColdCallForce {
    Y = 'Y',
    N = 'N',
}

/** Дефолт режима: не отбирать чужую работу. */
export const COLD_CALL_FORCE_DEFAULT = EnumColdCallForce.N;

/**
 * Режим обхода занятых клиентов (16.12.2026, alfacentr).
 *
 * Холодный обзвон ставят списком, и в список попадают клиенты, с которыми
 * уже работают. С флагом `Y` такой клиент пропускается ЦЕЛИКОМ: если у него
 * есть открытая сделка «ОП Основная» — чья угодно, в том числе самого
 * `responsible` и входная сделка хука, — ничего не закрывается, не создаётся
 * и не переназначается, задача не ставится; в карточку запуска уходит
 * пояснение. `force` при этом не играет роли. Открытой основной нет —
 * обычный старт по `force`.
 *
 * Флага нет или `N` — поведение прежнее, без изменений (решение владельца).
 *
 * Устаревший синоним `busy=skip`: режим расширен до трёх исходов одним
 * параметром `busy` и полем карточки «ОП ХО: клиент в работе»
 * (см. {@link XO_BUSY_MODES}); флаг оставлен, чтобы БП с ним работали.
 */
export enum EnumColdCallSkipBusy {
    Y = 'Y',
    N = 'N',
}

export class ColdCallQueryDto {
    @ApiProperty({
        description:
            'Тип CRM-сущности Bitrix, к которой привязан холодный звонок ' +
            '(компания, контакт, сделка или лид).',
        example: 'company',
        enum: EnumColdCallEntityType,
        type: String,
    })
    @IsEnum(EnumColdCallEntityType)
    entityType: EnumColdCallEntityType;

    @ApiProperty({
        description:
            'Идентификатор сущности Bitrix, по которой создаётся холодный звонок.',
        example: 'some entity id',
        type: String,
    })
    @IsString()
    entityId: string;

    @ApiPropertyOptional({
        description:
            'Ответственный за звонок — идентификатор пользователя Bitrix ' +
            'в формате hook (user_<id>).' +
            '\n\nНе передан — читается из поля карточки `xo_responsible`, которое робот заполняет ПЕРЕД вызовом хука. Нет и там — звонок не ставится, а в таймлайн сущности уходит запись, каких данных не хватило.',
        example: 'user_123',
        type: String,
    })
    @IsOptional()
    @IsBxHookUserId()
    responsible?: string;

    @ApiPropertyOptional({
        description:
            'Создатель/постановщик звонка — идентификатор пользователя Bitrix ' +
            'в формате hook (user_<id>).' +
            '\n\nНе передан — читается из поля карточки `xo_created`, которое робот заполняет ПЕРЕД вызовом хука. Нет и там — звонок не ставится, а в таймлайн сущности уходит запись, каких данных не хватило.',
        example: 'user_123',
        type: String,
    })
    @IsOptional()
    @IsBxHookUserId()
    created?: string;

    @ApiProperty({
        description:
            'Дедлайн звонка в сыром формате DD.MM.YYYY HH:mm:ss БЕЗ таймзоны. ' +
            'Трактуется как локальное время портала (PortalModel.getTimezone). ' +
            'Конвертация в server-time задач (Москва) и CRM-поля выполняется ' +
            'через BitrixDateTime на стороне use-case.',
        example: '01.07.2026 02:14:00',
        type: String,
        required: false,
    })
    @IsOptional()
    @IsString()
    deadline?: string; // raw 01.07.2026 02:14:00, локальное время портала

    @ApiPropertyOptional({
        description:
            'Название/тема холодного звонка.' +
            '\n\nНе передан — читается из поля карточки `xo_name`, которое робот заполняет ПЕРЕД вызовом хука. Нет и там — звонок не ставится, а в таймлайн сущности уходит запись, каких данных не хватило.',
        example: 'some name',
        type: String,
    })
    @IsOptional()
    @IsString()
    name?: string;

    @ApiProperty({
        description:
            'На обработку не влияет: ставится обычный обзвон отдела продаж. ' +
            'Обзвон для ТМЦ — отдельная ручка `cold-call-tmc`.',

        example: EnumColdCallIsTmc.Y,
        enum: EnumColdCallIsTmc,
        type: String,
    })
    @IsEnum(EnumColdCallIsTmc)
    isTmc: EnumColdCallIsTmc;

    @ApiProperty({
        description:
            'Режим старта по занятому клиенту. ' +
            'Y — забрать клиента: закрыть всю его открытую работу (сделки ОП, ' +
            'задачи, презентации, ЗПР, даты планов) и завести новую холодную ' +
            'на responsible. ' +
            'N — не отбирать: если у клиента есть открытая основная сделка ОП ' +
            'другого сотрудника, новая работа не создаётся, чужая не трогается, ' +
            'закрываются только входная сделка и её связи; иначе — полный старт. ' +
            'По умолчанию N.',
        example: EnumColdCallForce.N,
        enum: EnumColdCallForce,
        type: String,
        required: false,
        default: EnumColdCallForce.N,
    })
    @IsOptional()
    @IsEnum(EnumColdCallForce)
    force?: EnumColdCallForce;

    @ApiProperty({
        description:
            'Режим обхода занятых клиентов. ' +
            'Y — если у клиента есть открытая сделка «ОП Основная» (чья ' +
            'угодно), холодный обзвон по нему не выполняется вовсе: сделки и ' +
            'задачи не закрываются и не создаются, ответственные не ' +
            'меняются, в карточку запуска уходит пояснение; force при этом ' +
            'не учитывается. Открытой основной нет — обычный старт по force. ' +
            'N или не передан — режим выключен, поведение прежнее. ' +
            'Устаревший синоним busy=skip: если передан busy, действует он.',
        example: EnumColdCallSkipBusy.N,
        enum: EnumColdCallSkipBusy,
        type: String,
        required: false,
        default: EnumColdCallSkipBusy.N,
    })
    @IsOptional()
    @IsEnum(EnumColdCallSkipBusy)
    skipBusy?: EnumColdCallSkipBusy;

    @ApiProperty({
        description:
            'Клиент уже в работе — у него есть открытая сделка «ОП ' +
            'Основная», чья угодно. take — забрать клиента (то же, что ' +
            'force=Y). skip — обойти: ничего не закрывать, не создавать и ' +
            'не переназначать, задачу не ставить; в карточку запуска ' +
            'уходит пояснение. assign — задачу и сделку ХО поставить ' +
            'сотруднику, который ведёт основную сделку клиента, его работу ' +
            'не трогать. Не передан — из поля карточки «ОП ХО: клиент в ' +
            'работе» (op_xo_busy_mode), иначе решает force. Открытой ' +
            'основной у клиента нет — обычный старт по force.',
        example: 'skip',
        enum: [...XO_BUSY_MODES],
        type: String,
        required: false,
    })
    // Терпимо к роботу Битрикса: `busy=Skip ` и пустой `busy=` из
    // незаполненной переменной БП не должны ронять весь хук в 400 —
    // регистр и пробелы снимаем, пусто = не передан.
    @Transform(({ value }: { value: unknown }) =>
        typeof value === 'string'
            ? value.trim().toLowerCase() || undefined
            : value,
    )
    @IsOptional()
    @IsIn(XO_BUSY_MODES)
    busy?: XoBusyMode;
}
