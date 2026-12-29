import { ApiProperty } from '@nestjs/swagger';
import { IsNotEmpty, IsString } from 'class-validator';

export class TaskGroupsQueryDto {
    @ApiProperty({
        description: 'Домен портала Битрикс24, для которого нужны группы.',
        type: String,
        example: 'example.bitrix24.ru',
    })
    @IsString()
    @IsNotEmpty()
    domain: string;
}

export class TaskGroupsDto {
    @ApiProperty({
        description:
            'Группа задач звонков отдела сервиса. Пусто — на портале её не ' +
            'назначили (админка, «Группы звонков»).',
        type: Number,
        nullable: true,
        example: 45,
    })
    calls: number | null;

    @ApiProperty({
        description:
            'Группы задач «Сервисный сигнал»: выбранные в настройках отдела ' +
            'сервиса, а без них — известная группа портала. Пустой список — ' +
            'группы сигналов для портала не выбраны.',
        type: [Number],
        example: [34, 66],
    })
    signals: number[];
}
