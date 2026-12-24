import { ApiProperty } from '@nestjs/swagger';
import {
    KPI_DIGEST_SECTION_STATUSES,
    type KpiDigestSectionStatus,
} from '../constants/digest-progressive.const';
import {
    KPI_DIGEST_PRESENTATIONS_SECTION_STATUSES,
    type KpiDigestPresentationsSectionStatus,
} from '../constants/digest-presentations-mode.const';

/**
 * Состояние разделов дайджеста, которые считаются после основы (записи и
 * план дня, звонки). Основа в любом ответе с данными готова. Исходящий DTO —
 * без валидаторов.
 */
export class KpiDigestSectionsDto {
    @ApiProperty({
        description:
            'Задачи Битрикса: колонки задач у сотрудников и в сводке ' +
            '(employees[].tasks, summary.tasks, tasksMeta) и «Просрочено ' +
            'сейчас», от которого зависит состав «Ø все» (summary.usersCount). ' +
            'ready — посчитаны; pending — ещё считаются (только в ' +
            'промежуточном ответе: tasks — null, summary.usersCount — null, ' +
            'expired — нули); failed — Битрикс недоступен, причина в warnings; ' +
            'off — задачи дня выключены на портале или не задана группа задач ' +
            'обзвона.',
        type: String,
        enum: KPI_DIGEST_SECTION_STATUSES,
        example: 'ready',
    })
    tasks: KpiDigestSectionStatus;

    @ApiProperty({
        description:
            'Презентации и продажи дня (presentations) — считаются последними. ' +
            'ready — посчитаны; pending — ещё считаются (только в ' +
            'промежуточном ответе, presentations — null); failed — выборка ' +
            'сделок недоступна, причина в warnings; off — раздел выключен; ' +
            'deferred — запрос с presentations: onDemand, готовых в кэше не ' +
            'было, и они не считались (presentations — null, бывает и в ' +
            'итоге): чтобы получить их, повторить запрос с presentations: now ' +
            '(основа и задачи возьмутся из кэша частей).',
        type: String,
        enum: KPI_DIGEST_PRESENTATIONS_SECTION_STATUSES,
        example: 'ready',
    })
    presentations: KpiDigestPresentationsSectionStatus;
}
