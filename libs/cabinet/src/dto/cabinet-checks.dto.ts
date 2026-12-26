import { ApiProperty } from '@nestjs/swagger';
import type { ChannelCheckResult } from '../admin/cabinet-channel-check.service';

export class CabinetCheckResultDto implements ChannelCheckResult {
    @ApiProperty({
        description: 'Канал работает: сообщение доставлено.',
        type: Boolean,
        example: true,
    })
    ok!: boolean;

    @ApiProperty({
        description: 'Что произошло и что сделать — по-русски.',
        type: String,
        example: 'Сообщение доставлено — проверьте чат.',
    })
    message!: string;
}
