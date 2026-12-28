import { ApiProperty, OmitType, PickType } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import { IsOptional, IsUUID, ValidateNested } from 'class-validator';
import { InnerDealUpsertDto } from '../../inner-deal/dto/inner-deal.dto';
import {
    DEAL_SEND_WARNINGS,
    DealSendDto,
    DealSendWarning,
    SkippedDealFieldDto,
} from './deal-send.dto';

/** Сборка конструктора без адреса: сделки, под которую она ляжет, ещё нет. */
export class DealCreateSnapshotDto extends PickType(InnerDealUpsertDto, [
    'userId',
    'templateId',
    'rows',
] as const) {}

/** Новая сделка фоном: то же тело, что у обычной отправки, без `dealId`. */
export class DealCreateBackgroundDto extends OmitType(DealSendDto, [
    'dealId',
    'target',
    'requestKey',
] as const) {
    @ApiProperty({
        type: String,
        format: 'uuid',
        description:
            'Ключ нажатия «Создать сделку» (генерирует фронт). Повтор с тем же ключом возвращает прежнюю сделку, вторую не создаёт',
    })
    @IsUUID()
    requestKey: string;

    @ApiProperty({
        type: DealCreateSnapshotDto,
        required: false,
        nullable: true,
        description:
            'Сборка конструктора: ляжет под сделку, как только та появится. С ней вкладку можно закрыть, не дожидаясь Битрикса',
    })
    @IsOptional()
    @ValidateNested()
    @Type(() => DealCreateSnapshotDto)
    snapshot?: DealCreateSnapshotDto | null;
}

/** Создание принято: номер сделки отдаст статус задания. */
export class DealCreateAcceptedDto {
    @ApiProperty({
        type: String,
        format: 'uuid',
        description:
            'Задание создания; номер сделки и итог записи — GET konstructor/deal-send/status/{operationId}',
    })
    operationId: string;

    @ApiProperty({
        type: [SkippedDealFieldDto],
        description: 'Поля, значения которых записаны не будут, и почему',
    })
    skipped: SkippedDealFieldDto[];

    @ApiProperty({
        enum: DEAL_SEND_WARNINGS,
        isArray: true,
        description:
            'Предупреждения: stage_not_found — нет стадии «Документы», сделка встанет на первую',
    })
    warnings: DealSendWarning[];
}
