import { ApiProperty } from '@nestjs/swagger';
import {
    CALL_VIEW_MODES,
    CALL_VIEW_RECOMMENDATIONS,
    type CallViewMode,
    type CallViewRecommendations,
    type CallViewSettings,
} from '@lib/portal-lib/store/app-settings';
import type { CallView } from '../call-view.types';

/** Вид разбора звонка на портале — настройки страницы «Настройки отчёта». */
export class CallViewSettingsDto implements CallViewSettings {
    @ApiProperty({
        description:
            'Раскладка страницы звонка: full — полный разбор, как раньше; ' +
            'goal — разбор «от цели».',
        type: String,
        enum: CALL_VIEW_MODES,
        example: 'full',
    })
    mode: CallViewMode;

    @ApiProperty({
        description:
            'Числовые оценки разбора скрыты: сервер не отдаёт итоговую и ' +
            'взвешенную оценку, соответствие скрипту, пояснение к оценке, ' +
            'оценки разделов, баллы продвижения сделки, балл в пояснении к ' +
            'ошибке менеджера, оценки AI и руководителей, бейджи «Оценка ' +
            'срезана» и «Слабо: раздел»; порядок и отбор списка по оценке не ' +
            'действуют.',
        type: Boolean,
        example: false,
    })
    hideScores: boolean;

    @ApiProperty({
        description:
            'Общий разбор по разделам разговора скрыт: на странице звонка нет ' +
            'разделов, их мест в разговоре и ошибки менеджера, выведенной из ' +
            'оценки раздела «Презентация»; в списке — бейджей «Слабо: раздел».',
        type: Boolean,
        example: false,
    })
    hideBase: boolean;

    @ApiProperty({
        description:
            'Чек-листы «Хвост» и «5К» скрыты: на странице звонка нет их строк ' +
            'и строки «Сверка с отчётом менеджера» в итогах и мест их пунктов ' +
            'в разговоре.',
        type: Boolean,
        example: false,
    })
    hideChecklists: boolean;

    @ApiProperty({
        description:
            'Кому отдаются рекомендации разбора: all — всем; leaders — ' +
            'руководителю или суперпользователю, открывшему разбор по своей ' +
            'личной ссылке (из «Разборов звонков» и списков AI-аналитики); ' +
            'none — никому.',
        type: String,
        enum: CALL_VIEW_RECOMMENDATIONS,
        example: 'all',
    })
    recommendations: CallViewRecommendations;

    @ApiProperty({
        description:
            'Показывать число в сводке проверки по методике: сколько пунктов ' +
            'выполнено из скольких и счёт связок. false — чисел нет, статусы ' +
            'пунктов остаются.',
        type: Boolean,
        example: true,
    })
    summaryNumber: boolean;
}

/**
 * Вид разбора в ответе страницы звонка и списка: настройки портала и что
 * из этого вышло для открывшего.
 */
export class CallViewDto extends CallViewSettingsDto implements CallView {
    @ApiProperty({
        description:
            'Рекомендации отданы этому зрителю. false — их в ответе нет: ' +
            'настройка «никому» или «только руководителям», а разбор открыт ' +
            'не руководителем (или по обычной ссылке).',
        type: Boolean,
        example: true,
    })
    recommendationsShown: boolean;
}
