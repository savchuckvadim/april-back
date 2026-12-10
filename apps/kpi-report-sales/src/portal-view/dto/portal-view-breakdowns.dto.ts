import { ApiProperty } from '@nestjs/swagger';
import {
    ArrayMaxSize,
    IsArray,
    IsString,
    Matches,
    MaxLength,
} from 'class-validator';
import {
    REPORT_VIEW_BREAKDOWN_LIMITS,
    REPORT_VIEW_COLUMN_CODE_PATTERN,
    REPORT_VIEW_TAG_CODE_PATTERN,
    type ReportViewTagColumn,
} from '@lib/portal-lib/store/app-settings';
import { PORTAL_VIEW_MESSAGES } from '../portal-view.const';
import type { PortalViewTagOption } from '../portal-view.types';

/** Подколонки «в т. ч. <признак>»: признак и показатели, у которых они стоят. */
export class PortalViewTagColumnDto implements ReportViewTagColumn {
    @ApiProperty({
        description:
            'Код признака события: из каталога признаков портала либо ' +
            'автоматический (taken_to_work — «Взят в работу»). Строчная ' +
            'латиница и цифры, слова через одиночный «_».',
        type: String,
        maxLength: REPORT_VIEW_BREAKDOWN_LIMITS.codeLength,
        example: 'law_forum',
    })
    @IsString()
    @MaxLength(REPORT_VIEW_BREAKDOWN_LIMITS.codeLength)
    @Matches(REPORT_VIEW_TAG_CODE_PATTERN, {
        message: PORTAL_VIEW_MESSAGES.tagCode,
    })
    tag: string;

    @ApiProperty({
        description:
            'Коды колонок событий (действия и сводные «План» / ' +
            '«Результативные»), за которыми встаёт подколонка признака. ' +
            'Повторы отбрасываются; признак без показателей не хранится. Не ' +
            `больше ${REPORT_VIEW_BREAKDOWN_LIMITS.indicators} кодов.`,
        type: [String],
        maxItems: REPORT_VIEW_BREAKDOWN_LIMITS.indicators,
        example: ['presentation_done'],
    })
    @IsArray()
    @ArrayMaxSize(REPORT_VIEW_BREAKDOWN_LIMITS.indicators)
    @IsString({ each: true })
    @MaxLength(REPORT_VIEW_BREAKDOWN_LIMITS.codeLength, { each: true })
    @Matches(REPORT_VIEW_COLUMN_CODE_PATTERN, {
        each: true,
        message: PORTAL_VIEW_MESSAGES.columnCode,
    })
    indicators: string[];
}

/** Признак события, по которому можно завести подколонку. */
export class PortalViewTagOptionDto implements PortalViewTagOption {
    @ApiProperty({
        description: 'Код признака — его присылают в подколонках признаков.',
        type: String,
        example: 'law_forum',
    })
    code: string;

    @ApiProperty({
        description:
            'Название признака из каталога признаков портала (настройки ' +
            '«Звонков»); у автоматических — встроенное.',
        type: String,
        example: 'Юрфорум',
    })
    title: string;
}
