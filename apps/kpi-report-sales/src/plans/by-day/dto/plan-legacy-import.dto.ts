import { ApiProperty } from '@nestjs/swagger';

/** Итог первого переноса полей пользователя в нормы. */
export class PlanLegacyImportResponseDto {
    @ApiProperty({
        description:
            'Нормы у портала уже были — перенос не делался, ничего не ' +
            'изменено («уже перенесено»). Повторного переноса и сверки полей ' +
            'с нормами нет: сохранения старым окном планов приходят журналом.',
        type: Boolean,
        example: false,
    })
    alreadyImported: boolean;

    @ApiProperty({
        description:
            'Когда был первый перенос (ISO 8601); null — отметки нет (нормы ' +
            'заводили без переноса).',
        type: String,
        nullable: true,
        example: '2026-12-15T09:30:00.000Z',
    })
    importedAt: string | null;

    @ApiProperty({
        description:
            'Сколько личных норм создано этим переносом (0 — уже перенесено ' +
            'или в полях не было планов).',
        type: Number,
        example: 42,
    })
    norms: number;

    @ApiProperty({
        description: 'У скольких сотрудников в полях были планы.',
        type: Number,
        example: 9,
    })
    users: number;
}
