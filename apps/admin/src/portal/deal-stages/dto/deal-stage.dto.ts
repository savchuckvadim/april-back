import { ApiProperty } from '@nestjs/swagger';

/**
 * Живая стадия воронки сделок портала — строка списка выбора в админке.
 *
 * `id` отдаётся В ТОМ ЖЕ виде, в каком его принимает `crm.deal.update`
 * (`C97:UC_YJOC8K`): настройки портала хранят именно его, поэтому
 * преобразовывать значение на фронте не нужно.
 */
export class DealStageDto {
    @ApiProperty({
        description:
            'Идентификатор стадии для записи в сделку и в настройку ' +
            'портала: «C<воронка>:<стадия>» у непервой воронки и просто ' +
            '«<стадия>» у общей (воронка 0).',
        type: String,
        example: 'C97:UC_YJOC8K',
    })
    id!: string;

    @ApiProperty({
        description: 'Название стадии, как его видит владелец портала.',
        type: String,
        example: 'Прозвон',
    })
    name!: string;

    @ApiProperty({
        description:
            'Код стадии в нашем слепке портала (канон portal-lib). null — ' +
            'стадии нет в каноне: её завёл владелец портала руками, и ' +
            'адресовать её можно только настройкой. Ради таких стадий ручка ' +
            'и сделана.',
        type: String,
        nullable: true,
        example: null,
    })
    code!: string | null;

    @ApiProperty({
        description:
            'Семантика стадии в Битриксе: «S» — успешная, «F» — ' +
            'провальная, null — промежуточная (сделка в работе).',
        type: String,
        nullable: true,
        example: null,
    })
    semantics!: string | null;
}

/** Ответ ручки живых стадий воронки. */
export class DealStagesResponseDto {
    @ApiProperty({
        description: 'Домен портала, у которого читались стадии.',
        type: String,
        example: 'gsr.bitrix24.ru',
    })
    domain!: string;

    @ApiProperty({
        description:
            'Идентификатор воронки сделок в Битриксе, стадии которой ' +
            'вернулись («0» — общая воронка «Продажи»).',
        type: String,
        example: '97',
    })
    categoryBitrixId!: string;

    @ApiProperty({
        description: 'Название воронки.',
        type: String,
        example: 'ОП Основная',
    })
    categoryName!: string;

    @ApiProperty({
        description: 'Стадии воронки в порядке, заданном на портале.',
        type: [DealStageDto],
    })
    stages!: DealStageDto[];
}
