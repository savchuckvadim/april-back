import { ApiProperty } from '@nestjs/swagger';
import { PlanNormDto } from './plan-norms.dto';

export class PlanNormApplyCommonResponseDto {
    @ApiProperty({
        description: 'Созданная версия нормы «для всех».',
        type: PlanNormDto,
    })
    common: PlanNormDto;

    @ApiProperty({
        description:
            'Созданные личные версии-исключения — по одной на сотрудника из ' +
            'keepUserIds, в порядке списка (без повторов); нет исключений — ' +
            'пусто.',
        type: [PlanNormDto],
    })
    kept: PlanNormDto[];

    @ApiProperty({
        description:
            'Удалённые будущие личные версии из deleteFutureIds (состояние — ' +
            'future: были будущими); не просили — пусто.',
        type: [PlanNormDto],
    })
    deleted: PlanNormDto[];

    @ApiProperty({
        description:
            'Поставлено ли в очередь зеркало плана по нормам в поля ' +
            'пользователя — один раз на всё применение (норма начинается не ' +
            'позже конца текущего года); false — не нужно или постановка не ' +
            'удалась (догонит ночное зеркало).',
        type: Boolean,
        example: true,
    })
    mirrorQueued: boolean;
}

export class PlanNormApplyCommonPreviewResponseDto {
    @ApiProperty({
        description: 'Дата начала общей нормы из запроса (YYYY-MM-DD).',
        type: String,
        example: '2026-12-01',
    })
    validFrom: string;

    @ApiProperty({
        description:
            'Чьи личные нормы общая заменит с этой даты — сотрудники ' +
            'отделов продаж в периметре: версия, которая действовала бы у ' +
            'сотрудника в эту дату (своя личная, начавшаяся раньше даты ' +
            'общей), с состоянием на сегодня. По возрастанию Bitrix ID. ' +
            'Личная с той же датой остаётся сама и сюда не попадает. id — ' +
            'в expectedReplacedIds применения.',
        type: [PlanNormDto],
    })
    replaced: PlanNormDto[];

    @ApiProperty({
        description:
            'Скольких ещё личных норм общая коснётся — у сотрудников не из ' +
            'отделов продаж (уволенные, из других отделов) или вне ' +
            'периметра: их нет на экране, исключением их не оставить.',
        type: Number,
        minimum: 0,
        example: 3,
    })
    othersReplaced: number;

    @ApiProperty({
        description:
            'Чьи личные нормы продолжат действовать и после общей — ' +
            'сотрудники отделов продаж в периметре: личные версии с датой ' +
            'начала не раньше даты общей (с той же датой — важнее личная; ' +
            'позже — начнётся позже и перекроет общую), включая будущие ' +
            '(состояние future — их можно удалить через deleteFutureIds). ' +
            'Версия, которую заменила созданная позже с той же датой, сюда ' +
            'не попадает. По Bitrix ID, затем по дате начала. id — в ' +
            'expectedStaysIds применения.',
        type: [PlanNormDto],
    })
    staysPersonal: PlanNormDto[];

    @ApiProperty({
        description:
            'Сотрудники отделов продаж в периметре, у которых на эту дату ' +
            'нормы нет вовсе (ни личной, ни общей): с этой даты общая даст ' +
            'им план — при прошлой дате и за прошлые дни. По возрастанию ' +
            'Bitrix ID; структура отделов не прочиталась — среди тех, у кого ' +
            'есть личные нормы.',
        type: [Number],
        example: [40],
    })
    newPlanUserIds: number[];
}
