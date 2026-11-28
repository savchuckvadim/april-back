import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
    AnalysisPreviewTextSet,
    AnalysisPreviewTexts,
} from '@lib/call-lib/call-report/analysis-preview';
import {
    AnalysisPreviewTextDealProgressDto,
    AnalysisPreviewTextMethodologyDto,
    AnalysisPreviewTextNextStepDto,
    AnalysisPreviewTextObjectionDto,
    AnalysisPreviewTextSectionDto,
} from './analysis-preview-texts-parts.dto';

/** Тексты одного разбора: всё, что в нём есть текстом (пустое опущено). */
export class AnalysisPreviewTextSetDto implements AnalysisPreviewTextSet {
    @ApiPropertyOptional({
        description: 'Краткое резюме разговора.',
        example: 'Менеджер провёл презентацию, клиент попросил счёт.',
        type: String,
    })
    summary?: string;

    @ApiPropertyOptional({
        description: 'Почему поставлена такая оценка.',
        example: 'Хорошее выявление потребностей, слабое закрытие.',
        type: String,
    })
    scoreExplanation?: string;

    @ApiPropertyOptional({
        description: 'Рекомендации сотруднику одним текстом.',
        example: 'Назначать дату следующего контакта в конце разговора.',
        type: String,
    })
    employeeRecommendations?: string;

    @ApiPropertyOptional({
        description: 'Рекомендации списком.',
        example: ['Уточнять, кто принимает решение'],
        type: [String],
    })
    recommendations?: string[];

    @ApiPropertyOptional({
        description: 'Разбор речи менеджера.',
        example: 'Говорит уверенно, но перебивает клиента.',
        type: String,
    })
    speechAnalysis?: string;

    @ApiPropertyOptional({
        description: 'Разбор «хвоста» презентации.',
        example: 'Спросил о решении, но не предложил следующий шаг.',
        type: String,
    })
    hvostAnalysis?: string;

    @ApiPropertyOptional({
        description: 'Разбор блока 5К.',
        example: 'Не выяснены коллеги клиента.',
        type: String,
    })
    fiveKAnalysis?: string;

    @ApiPropertyOptional({
        description: 'Сверка отчёта менеджера с разговором.',
        example: 'В отчёте указан показ, в разговоре его не было.',
        type: String,
    })
    reportComparison?: string;

    @ApiPropertyOptional({
        description: 'Причина отказа клиента словами.',
        example: 'Уже пользуются другой системой.',
        type: String,
    })
    refusalReason?: string;

    @ApiPropertyOptional({
        description: 'Приоритет разбора звонка руководителем.',
        example: 'Плановый разбор',
        type: String,
    })
    coachingPriority?: string;

    @ApiPropertyOptional({
        description: 'Исход разговора.',
        example: 'Перезвон с датой',
        type: String,
    })
    outcome?: string;

    @ApiPropertyOptional({
        description: 'Следующий шаг: назначен ли, формулировка, дата.',
        type: AnalysisPreviewTextNextStepDto,
    })
    nextStep?: AnalysisPreviewTextNextStepDto;

    @ApiPropertyOptional({
        description: 'Разделы разговора с их текстами.',
        type: [AnalysisPreviewTextSectionDto],
    })
    sections?: AnalysisPreviewTextSectionDto[];

    @ApiPropertyOptional({
        description: 'Возражения клиента: формулировка, отработка, итог.',
        type: [AnalysisPreviewTextObjectionDto],
    })
    objections?: AnalysisPreviewTextObjectionDto[];

    @ApiPropertyOptional({
        description: 'Результат методики; нет — методика не применялась.',
        type: AnalysisPreviewTextMethodologyDto,
    })
    methodology?: AnalysisPreviewTextMethodologyDto;

    @ApiPropertyOptional({
        description: 'Продвижение сделки по звонку словами.',
        type: AnalysisPreviewTextDealProgressDto,
    })
    dealProgress?: AnalysisPreviewTextDealProgressDto;
}

/**
 * Тексты проверочного разбора и действующего: «до» и «после» кладутся
 * рядом.
 */
export class AnalysisPreviewTextsDto implements AnalysisPreviewTexts {
    @ApiProperty({
        description: 'Тексты проверочного разбора.',
        type: AnalysisPreviewTextSetDto,
    })
    after: AnalysisPreviewTextSetDto;

    @ApiPropertyOptional({
        description:
            'Тексты действующего разбора; нет — действующего разбора нет ' +
            'или в нём нет читаемых текстов.',
        type: AnalysisPreviewTextSetDto,
    })
    before?: AnalysisPreviewTextSetDto;
}
