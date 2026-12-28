import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    IsArray,
    IsInt,
    IsNotEmpty,
    IsOptional,
    IsString,
    IsUUID,
    Min,
} from 'class-validator';
import { Type } from 'class-transformer';
import type { SsRestoreSessionCandidate } from '../types/ss-restore.types';

/** Фаза 1: dry-run поиск потерянных «СС Состоялся» (ничего не пишет). */
export class SsRestoreScanDto {
    @ApiProperty({
        description: 'Домен портала Bitrix24.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    @IsString()
    @IsNotEmpty()
    domain: string;

    @ApiPropertyOptional({
        description:
            'Нижняя граница закрытия задач (ISO-дата). По умолчанию — ' +
            '2026-05-01.',
        example: '2026-05-01',
        type: String,
        default: '2026-05-01',
    })
    @IsOptional()
    @IsString()
    from?: string;

    @ApiPropertyOptional({
        description: 'Верхняя граница закрытия задач (ISO-дата).',
        example: '2026-08-31',
        type: String,
    })
    @IsOptional()
    @IsString()
    to?: string;

    @ApiPropertyOptional({
        description:
            'ID рабочих групп СС (их может быть несколько). По умолчанию — ' +
            'настройка портала «Группы задач сервисных сигналов», а без неё ' +
            'группа из кода (gsr → 9, april → 34). Портал коду незнаком и ' +
            'группы не выбраны — ошибка 400.',
        example: [9],
        type: [Number],
    })
    @IsOptional()
    @IsArray()
    @Type(() => Number)
    @IsInt({ each: true })
    groupIds?: number[];

    @ApiPropertyOptional({
        description:
            'Ограничить число сканируемых задач (для пробных прогонов).',
        example: 20,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    limit?: number;
}

/** Фаза 2: запись выбранных кандидатов. */
export class SsRestoreApplyDto {
    @ApiProperty({
        description:
            'Номер операции из ответа scan. Живёт 1 час, потом поиск нужно ' +
            'повторить.',
        example: '3b2e6a52-6a19-4c85-9f1e-2d4b7c8a9e10',
        type: String,
    })
    @IsUUID()
    operationId: string;

    @ApiPropertyOptional({
        description:
            'ID задач для восстановления (из кандидатов scan). ' +
            'Без списка — все кандидаты сессии.',
        example: [328341],
        type: [Number],
    })
    @IsOptional()
    @IsArray()
    @Type(() => Number)
    @IsInt({ each: true })
    taskIds?: number[];

    @ApiPropertyOptional({
        description:
            'Сколько кандидатов записать за один вызов, чтобы идти ' +
            'небольшими пачками. Не указано — все выбранные.',
        example: 10,
        type: Number,
        minimum: 1,
    })
    @IsOptional()
    @IsInt()
    @Min(1)
    limit?: number;
}

/** Сброс сессии scan. */
export class SsRestoreOperationDto {
    @ApiProperty({
        description: 'Номер операции из ответа scan, которую нужно забыть.',
        example: '3b2e6a52-6a19-4c85-9f1e-2d4b7c8a9e10',
        type: String,
    })
    @IsUUID()
    operationId: string;
}

/** Кандидат на восстановление (превью «после»). */
export class SsRestoreCandidateDto implements SsRestoreSessionCandidate {
    @ApiProperty({
        description: 'ID закрытой задачи сервисного сигнала в Битрикс24.',
        example: 328341,
        type: Number,
    })
    taskId: number;

    @ApiProperty({
        description: 'Заголовок задачи: по нему её легко узнать в списке.',
        example: '(7473677) Зафиксирован факт отказа… (5103)',
        type: String,
    })
    title: string;

    @ApiProperty({
        description: 'Когда задачу закрыли, как отдал Битрикс24 (ISO 8601).',
        example: '2026-05-12T09:15:00+03:00',
        type: String,
    })
    closedDate: string;

    @ApiProperty({
        description:
            'ID ответственного за задачу. Он же станет ответственным в ' +
            'восстановленной строке.',
        example: 127,
        type: Number,
    })
    responsibleId: number;

    @ApiProperty({
        description:
            'ID компании, к которой привязана задача. Задачи без компании ' +
            'уходят в skipped.',
        example: 98511,
        type: Number,
        nullable: true,
    })
    companyId: number | null;

    @ApiProperty({
        description:
            'ID сделки, к которой привязана задача; null — привязки нет.',
        example: 172003,
        type: Number,
        nullable: true,
    })
    dealId: number | null;

    @ApiProperty({
        description:
            'ID контакта из строки «Создан», а если там его нет — из ' +
            'привязок задачи; null — контакта нет.',
        example: 55123,
        type: Number,
        nullable: true,
    })
    contactId: number | null;

    @ApiProperty({
        description:
            'Привязки задачи к CRM: CO_ — компания, D_ — сделка, C_ — ' +
            'контакт. Переходят в восстановленную строку.',
        example: ['CO_98511', 'D_172003'],
        type: [String],
    })
    ufCrmTask: string[];

    @ApiProperty({
        description:
            'Последний комментарий ответственного в задаче, а если он не ' +
            'писал — последний из всех. Пусто — комментариев нет или их не ' +
            'удалось прочитать.',
        example: 'Созвонились, вопрос решён',
        type: String,
    })
    comment: string;

    @ApiProperty({
        description:
            'ID строки «Создан» этой задачи в списке «ОРК История»; null — ' +
            'не нашли.',
        example: 1375047,
        type: Number,
        nullable: true,
    })
    createdRowId: number | null;

    @ApiProperty({
        description:
            'Дата, с которой запишется строка «Состоялся»: дата закрытия ' +
            'задачи в формате ДД.ММ.ГГГГ ЧЧ:ММ:СС.',
        example: '12.05.2026 09:15:00',
        type: String,
    })
    elementDate: string;
}

/** Задача, которую scan не предлагает восстанавливать. */
export class SsRestoreSkippedDto {
    @ApiProperty({
        description: 'ID пропущенной задачи в Битрикс24.',
        example: 328000,
        type: Number,
    })
    taskId: number;

    @ApiProperty({
        description:
            'Почему задача пропущена: no_company — к ней не привязана ' +
            'компания, already_done — строка «Состоялся» уже есть.',
        example: 'already_done',
        type: String,
    })
    reason: string;
}

/** Итог scan: что можно восстановить и номер операции. */
export class SsRestoreScanResponseDto {
    @ApiProperty({
        description: 'Домен портала, на котором искали.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description:
            'Номер операции: передайте его в apply, чтобы записать, или в ' +
            'discard, чтобы забыть список. Живёт 1 час.',
        example: '3b2e6a52-6a19-4c85-9f1e-2d4b7c8a9e10',
        type: String,
    })
    operationId: string;

    @ApiProperty({
        description:
            'Сколько закрытых задач СС проверено за период с учётом limit: ' +
            'кандидаты и пропущенные вместе.',
        example: 57,
        type: Number,
    })
    totalTasks: number;

    @ApiProperty({
        description:
            'Задачи без строки «Состоялся»: их можно записать через apply.',
        type: [SsRestoreCandidateDto],
    })
    candidates: SsRestoreCandidateDto[];

    @ApiProperty({
        description: 'Пропущенные задачи с причиной.',
        type: [SsRestoreSkippedDto],
    })
    skipped: SsRestoreSkippedDto[];
}

/** Записанная строка «Сервисный сигнал Состоялся». */
export class SsRestoreAppliedDto {
    @ApiProperty({
        description: 'ID задачи, по которой записана строка.',
        example: 328341,
        type: Number,
    })
    taskId: number;

    @ApiProperty({
        description: 'ID созданной строки в списке «ОРК История».',
        example: 1390001,
        oneOf: [{ type: 'number' }, { type: 'string' }],
    })
    elementId: number | string;
}

/** Задача, строку по которой Битрикс24 не принял. */
export class SsRestoreFailedDto {
    @ApiProperty({
        description: 'ID задачи, строку по которой записать не удалось.',
        example: 328341,
        type: Number,
    })
    taskId: number;

    @ApiProperty({
        description:
            'Ответ Битрикс24 с кодом ошибки. Задача остаётся в списке, ' +
            'apply можно повторить.',
        example: 'ERROR_ELEMENT_FIELD_VALUE: …',
        type: String,
    })
    error: string;
}

/** Итог apply по выбранным кандидатам. */
export class SsRestoreApplyResponseDto {
    @ApiProperty({
        description: 'Домен портала, на который записывали.',
        example: 'gsr.bitrix24.ru',
        type: String,
    })
    domain: string;

    @ApiProperty({
        description: 'Задачи, по которым строка записана.',
        type: [SsRestoreAppliedDto],
    })
    applied: SsRestoreAppliedDto[];

    @ApiProperty({
        description: 'Задачи, по которым запись не удалась.',
        type: [SsRestoreFailedDto],
    })
    failed: SsRestoreFailedDto[];

    @ApiProperty({
        description:
            'ID задач, строка по которым уже восстановлена раньше: второй ' +
            'раз она не создаётся.',
        example: [328000],
        type: [Number],
    })
    skippedAlreadyExists: number[];

    @ApiProperty({
        description: 'Сколько кандидатов осталось записать.',
        example: 12,
        type: Number,
    })
    remaining: number;
}

/** Итог discard. */
export class SsRestoreDiscardResponseDto {
    @ApiProperty({
        description:
            'Удалён ли список. false — его уже не было: прошёл час или всё ' +
            'записано.',
        example: true,
        type: Boolean,
    })
    discarded: boolean;
}
