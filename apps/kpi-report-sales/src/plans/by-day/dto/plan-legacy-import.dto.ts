import { ApiProperty } from '@nestjs/swagger';

/** Состояние переноса и сверки полей пользователя с нормами. */
export class PlanLegacyImportResponseDto {
    @ApiProperty({
        description:
            'Когда перенос полей пользователя в нормы выполнен (ISO 8601).',
        type: String,
        example: '2026-12-15T09:30:00.000Z',
    })
    importedAt: string;

    @ApiProperty({
        description:
            'Сколько норм создано переносом (0 — перенос был раньше или полей не было).',
        type: Number,
        example: 42,
    })
    norms: number;

    @ApiProperty({
        description: 'У скольких сотрудников были значения в полях.',
        type: Number,
        example: 9,
    })
    users: number;

    @ApiProperty({
        description:
            'Когда последний раз сверяли поля пользователя с нормами (ISO ' +
            '8601): поля, изменённые в обход норм (при выключенной ' +
            'настройке), становятся личными нормами с начала текущего месяца.',
        type: String,
        nullable: true,
        example: '2026-12-15T09:30:00.000Z',
    })
    reconciledAt: string | null;
}
