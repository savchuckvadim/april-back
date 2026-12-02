import { ApiPropertyOptional } from '@nestjs/swagger';
import { IsIn, IsOptional, IsString } from 'class-validator';
import { IsBooleanFlag } from '@lib/core/decorators/dto/boolean-flag.decorator';
import {
    CALL_VIEW_MODES,
    CALL_VIEW_RECOMMENDATIONS,
    type CallViewMode,
    type CallViewRecommendations,
} from '@lib/portal-lib/store/app-settings';
import { PORTAL_VIEW_MESSAGES } from '../portal-view.const';
import type { CallViewChangesInput } from '../portal-view-call-view.util';

const FLAG_MESSAGE = { message: PORTAL_VIEW_MESSAGES.callViewFlag } as const;

/**
 * Изменения вида разбора звонка в запросе сохранения «Настроек отчёта»:
 * меняются только переданные поля, не переданное (и null) остаётся как было.
 *
 * Флаги — через `@IsBooleanFlag`: под глобальным пайпом с неявным
 * приведением голый `@IsBoolean` пропускал строку `"false"` как `true`.
 */
export class PortalViewCallViewChangesDto implements CallViewChangesInput {
    @ApiPropertyOptional({
        description:
            'Раскладка страницы звонка: full — полный разбор, как раньше; ' +
            'goal — разбор «от цели».',
        type: String,
        enum: CALL_VIEW_MODES,
        example: 'goal',
    })
    @IsOptional()
    @IsString({ message: PORTAL_VIEW_MESSAGES.callViewMode })
    @IsIn(CALL_VIEW_MODES, { message: PORTAL_VIEW_MESSAGES.callViewMode })
    mode?: CallViewMode;

    @ApiPropertyOptional({
        description:
            'Скрыть числовые оценки разбора на странице звонка и в списке ' +
            '«Разборы звонков» (и бейджи «Оценка срезана», «Слабо: раздел»).',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBooleanFlag(FLAG_MESSAGE)
    hideScores?: boolean;

    @ApiPropertyOptional({
        description:
            'Скрыть общий разбор по разделам разговора (и бейджи «Слабо: ' +
            'раздел» в списке).',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBooleanFlag(FLAG_MESSAGE)
    hideBase?: boolean;

    @ApiPropertyOptional({
        description:
            'Скрыть чек-листы «Хвост» и «5К» и сверку с отчётом менеджера на ' +
            'странице звонка.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBooleanFlag(FLAG_MESSAGE)
    hideChecklists?: boolean;

    @ApiPropertyOptional({
        description:
            'Кому отдавать рекомендации разбора: all — всем; leaders — ' +
            'руководителю и суперпользователю, открывшему разбор по своей ' +
            'личной ссылке из отчёта; none — никому.',
        type: String,
        enum: CALL_VIEW_RECOMMENDATIONS,
        example: 'leaders',
    })
    @IsOptional()
    @IsString({ message: PORTAL_VIEW_MESSAGES.callViewRecommendations })
    @IsIn(CALL_VIEW_RECOMMENDATIONS, {
        message: PORTAL_VIEW_MESSAGES.callViewRecommendations,
    })
    recommendations?: CallViewRecommendations;

    @ApiPropertyOptional({
        description:
            'Показывать число в сводке проверки по методике (выполнено N из ' +
            'M, счёт связок). false — только статусы пунктов.',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBooleanFlag(FLAG_MESSAGE)
    summaryNumber?: boolean;
}
