import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    IsIn,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    Min,
} from 'class-validator';
import { InitSupplyDto } from '../../init-supply/dto/init-supply.dto';

/** Что делать с сервисной сделкой: создать новую или обновить существующую. */
export type DirectServiceDealMode = 'create' | 'update';

/** Runtime-список режимов: используется и в @IsIn, и в Swagger. */
export const DIRECT_SERVICE_DEAL_MODES = [
    'create',
    'update',
] as const satisfies readonly DirectServiceDealMode[];

/** Данные для окна «Передать в отдел сервиса»: сделка, которую передают. */
export class DirectServiceDealPrepareDto {
    @ApiProperty({
        type: String,
        example: 'gsr.bitrix24.ru',
        description: 'Домен портала. Сверяется с сессией портала.',
    })
    @IsNotEmpty()
    @IsString()
    domain: string;

    @ApiProperty({
        type: Number,
        example: 159701,
        description: 'Сделка отдела продаж, которую передают в сервис.',
    })
    @IsInt()
    @Min(1)
    @Type(() => Number)
    sourceDealId: number;
}

/**
 * Облегчённая передача в отдел сервиса: сервисная сделка создаётся прямо из
 * конструктора, без заявки RPA «Поставка».
 *
 * Тело то же, что у `konstructor/init-supply` (его собирает тот же код
 * конструктора), плюс поля окна передачи:
 *  - `managerOsId`: менеджер ОС, обязателен;
 *  - `clientArmId`: рег. лист компании; пусто: в компании остаётся текущий;
 *  - `complectArmIds`: id комплектов в АРМ, поле сделки; можно пусто.
 */
export class DirectServiceDealDto extends InitSupplyDto {
    @ApiProperty({
        type: Number,
        example: 77,
        description:
            'Менеджер отдела сервиса: ответственный сервисной сделки, ' +
            'компании и её контактов.',
    })
    @IsInt()
    @Min(1)
    @Type(() => Number)
    managerOsId: number;

    @ApiProperty({
        type: String,
        format: 'uuid',
        example: '2f9d5c1e-7c3b-4d0a-9d52-4a2d6f5a1b10',
        description:
            'Ключ операции: один на открытое окно передачи. Повтор с тем же ' +
            'ключом второй сделки не создаёт: с теми же данными отдаёт ' +
            'готовый ответ, с поправленными обновляет уже созданную.',
    })
    @IsUUID()
    operationId: string;

    @ApiPropertyOptional({
        type: String,
        enum: DIRECT_SERVICE_DEAL_MODES,
        default: 'create',
        description:
            'create: создать новую сервисную сделку. update: обновить уже ' +
            'созданную, её id передаётся в targetDealId.',
    })
    @IsOptional()
    @IsString()
    @IsIn(DIRECT_SERVICE_DEAL_MODES as unknown as string[])
    mode?: DirectServiceDealMode;

    @ApiPropertyOptional({
        type: Number,
        example: 159800,
        description:
            'Сервисная сделка, которую обновляем. Обязательна при mode = ' +
            'update; при create не используется.',
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Type(() => Number)
    targetDealId?: number;

    @ApiPropertyOptional({
        type: Number,
        nullable: true,
        example: 159800,
        description:
            'Сервисная сделка, которую окно показало менеджеру ' +
            '(existingServiceDeal.id). При mode = create сервер ищет ещё раз: ' +
            'нашлась другая сделка, ответ 409. Окно ничего не показало: null ' +
            'или поля нет.',
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    @Type(() => Number)
    knownServiceDealId?: number | null;
}

/** Уже созданная сервисная сделка по этой же базовой сделке. */
export class ExistingServiceDealDto {
    @ApiProperty({ type: Number, example: 159800 })
    id: number;

    @ApiProperty({ type: String, nullable: true })
    title: string | null;

    @ApiProperty({ type: String, nullable: true, example: 'C5:REG_ONE' })
    stageId: string | null;

    @ApiProperty({
        type: String,
        nullable: true,
        description: 'Дата создания сделки (DATE_CREATE, как отдал Битрикс).',
        example: '2026-09-01T10:15:00+03:00',
    })
    createdAt: string | null;

    @ApiProperty({
        type: String,
        enum: ['link', 'company'],
        description:
            'Как нашли: link: по полю-связи с базовой сделкой (надёжно), ' +
            'company: по компании в сервисной воронке (вероятная связь, ' +
            'менеджеру её показывают отдельно).',
    })
    matchedBy: 'link' | 'company';
}

/** Что показать в окне до передачи. */
export class DirectServiceDealPrepareResponseDto {
    @ApiProperty({ type: Number, nullable: true })
    companyId: number | null;

    @ApiProperty({ type: String, nullable: true })
    companyTitle: string | null;

    @ApiProperty({
        type: String,
        nullable: true,
        description:
            'Текущий рег. лист компании: менеджер видит его и решает, ' +
            'оставить или заменить.',
    })
    currentRegistrationList: string | null;

    @ApiProperty({
        type: [String],
        description:
            'Id комплектов в АРМ, которые уже записаны в сделке (поле ' +
            '`rpa_arm_complect_id`). Поля на портале нет: пустой список.',
    })
    complectArmIds: string[];

    @ApiProperty({
        type: ExistingServiceDealDto,
        nullable: true,
        description:
            'Сервисная сделка, уже созданная по этой базовой. Есть: ' +
            'конструктор спрашивает менеджера, обновить её (mode = update, ' +
            'targetDealId = id) или создать новую (mode = create).',
    })
    existingServiceDeal: ExistingServiceDealDto | null;

    @ApiProperty({
        type: Boolean,
        description:
            'Битрикс не ответил на поиск сервисной сделки: есть ли она, ' +
            'неизвестно. Окно предупреждает менеджера, а перед созданием ' +
            'сервер ищет ещё раз.',
    })
    isServiceDealCheckFailed: boolean;
}

/** Результат передачи. */
export class DirectServiceDealResponseDto {
    @ApiProperty({
        type: Number,
        example: 159800,
        description: 'Id сервисной сделки.',
    })
    dealId: number;

    @ApiProperty({
        type: String,
        enum: ['created', 'updated'],
        description:
            'created: сервисная сделка создана, updated: обновлена ' +
            'существующая (mode = update).',
    })
    action: 'created' | 'updated';

    @ApiProperty({
        type: Number,
        description: 'Сколько вариантов комплекта перенесено.',
    })
    variantsCopied: number;

    @ApiProperty({
        type: [String],
        description:
            'Что не удалось после записи сделки, текстом для менеджера. ' +
            'Сделка при этом есть. Пустой список: всё прошло.',
    })
    warnings: string[];
}
