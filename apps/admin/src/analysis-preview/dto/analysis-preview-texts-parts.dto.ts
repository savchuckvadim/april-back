import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import type {
    AnalysisPreviewTextCheckpoint,
    AnalysisPreviewTextDealProgress,
    AnalysisPreviewTextMethodology,
    AnalysisPreviewTextNextStep,
    AnalysisPreviewTextObjection,
    AnalysisPreviewTextSection,
} from '@lib/call-lib/call-report/analysis-preview';

/**
 * Части текстов разбора в результате проверки: раздел, возражение, шаг,
 * методика. Пустая часть в ответе отсутствует; коды заменены русскими
 * подписями.
 */

/** Раздел разговора: название и все его тексты как в разборе. */
export class AnalysisPreviewTextSectionDto
    implements AnalysisPreviewTextSection
{
    @ApiProperty({
        description: 'Название раздела разговора.',
        example: 'Выявление потребностей',
        type: String,
    })
    title: string;

    @ApiPropertyOptional({
        description: 'Разбор раздела.',
        example: 'Менеджер задал два вопроса о задачах бухгалтерии.',
        type: String,
    })
    analysis?: string;

    @ApiPropertyOptional({
        description: 'Совет менеджеру по разделу.',
        example: 'Уточнять, кто принимает решение о покупке.',
        type: String,
    })
    advice?: string;

    @ApiPropertyOptional({
        description: '«Как было»: фраза менеджера из разговора.',
        example: 'А что у вас сейчас по отчётности?',
        type: String,
    })
    asWas?: string;

    @ApiPropertyOptional({
        description: 'Слабые места раздела.',
        example: 'Не выяснил, кто принимает решение.',
        type: String,
    })
    weaknesses?: string;

    @ApiPropertyOptional({
        description: '«Как лучше»: варианты фраз.',
        example: ['Кто у вас принимает решение о покупке систем?'],
        type: [String],
    })
    alternatives?: string[];

    @ApiPropertyOptional({
        description: 'Дословная цитата, на которой стоит разбор раздела.',
        example: 'у нас всё в экселе',
        type: String,
    })
    quote?: string;
}

/** Возражение клиента: формулировка, отработано ли, чем кончилось. */
export class AnalysisPreviewTextObjectionDto
    implements AnalysisPreviewTextObjection
{
    @ApiProperty({
        description: 'Формулировка возражения.',
        example: 'Дорого для нашей организации',
        type: String,
    })
    objection: string;

    @ApiPropertyOptional({
        description: 'Отработано ли возражение; нет поля — разбор не ответил.',
        example: true,
        type: Boolean,
    })
    handled?: boolean;

    @ApiPropertyOptional({
        description: 'Как менеджер отработал возражение.',
        example: 'Назвал рассрочку и показал окупаемость.',
        type: String,
    })
    handling?: string;

    @ApiPropertyOptional({
        description: 'Первая реакция менеджера.',
        example: 'ответил по существу',
        type: String,
    })
    reaction?: string;

    @ApiPropertyOptional({
        description: 'Дословная цитата клиента.',
        example: 'это слишком дорого',
        type: String,
    })
    quote?: string;

    @ApiPropertyOptional({
        description: 'Чем кончилось возражение.',
        example: 'разговор продолжился',
        type: String,
    })
    outcome?: string;
}

/** Следующий шаг по итогам разговора. */
export class AnalysisPreviewTextNextStepDto
    implements AnalysisPreviewTextNextStep
{
    @ApiProperty({
        description: 'Назначен ли конкретный следующий шаг.',
        example: true,
        type: Boolean,
    })
    set: boolean;

    @ApiPropertyOptional({
        description: 'Формулировка шага: что именно и кто делает.',
        example: 'Показ системы по видеосвязи, подключится главный бухгалтер.',
        type: String,
    })
    description?: string;

    @ApiPropertyOptional({
        description: 'Дата шага (ГГГГ-ММ-ДД), если названа.',
        example: '2026-12-03',
        type: String,
    })
    date?: string;

    @ApiPropertyOptional({
        description: 'Время следующего контакта, как прозвучало.',
        example: 'после обеда',
        type: String,
    })
    time?: string;

    @ApiPropertyOptional({
        description: 'Цель следующего контакта.',
        example: 'показать систему директору',
        type: String,
    })
    goal?: string;

    @ApiPropertyOptional({
        description: 'Что делает клиент до следующего контакта.',
        example: 'Соберёт вопросы от бухгалтерии.',
        type: String,
    })
    clientAction?: string;

    @ApiPropertyOptional({
        description: 'Что делает менеджер до следующего контакта.',
        example: 'Пришлёт счёт и предложение.',
        type: String,
    })
    managerAction?: string;

    @ApiPropertyOptional({
        description: 'Вид шага.',
        example: 'Показ системы',
        type: String,
    })
    kind?: string;
}

/** Пункт методики: название, статус словами и комментарий разбора. */
export class AnalysisPreviewTextCheckpointDto
    implements AnalysisPreviewTextCheckpoint
{
    @ApiProperty({
        description: 'Формулировка пункта методики.',
        example: 'Выяснил задачи клиента до показа',
        type: String,
    })
    title: string;

    @ApiProperty({
        description: 'Статус пункта в этом разговоре.',
        example: 'выполнен',
        type: String,
    })
    status: string;

    @ApiPropertyOptional({
        description: 'Комментарий разбора: дословная цитата-подтверждение.',
        example: 'расскажите, чем занимается ваша бухгалтерия',
        type: String,
    })
    comment?: string;
}

/** Результат методики, если она применялась к разговору. */
export class AnalysisPreviewTextMethodologyDto
    implements AnalysisPreviewTextMethodology
{
    @ApiPropertyOptional({
        description: 'Название методики.',
        example: 'Методика презентации',
        type: String,
    })
    title?: string;

    @ApiProperty({
        description: 'Пункты методики по порядку.',
        type: [AnalysisPreviewTextCheckpointDto],
    })
    checkpoints: AnalysisPreviewTextCheckpointDto[];
}

/** Продвижение сделки по звонку: что было, что стало и почему. */
export class AnalysisPreviewTextDealProgressDto
    implements AnalysisPreviewTextDealProgress
{
    @ApiPropertyOptional({
        description: 'Оценка продвижения сделки по звонку, от 1 до 5.',
        example: 3,
        type: Number,
    })
    score?: number;

    @ApiPropertyOptional({
        description: 'Что было до разговора.',
        example: 'Клиент знал о системе только понаслышке.',
        type: String,
    })
    before?: string;

    @ApiPropertyOptional({
        description: 'Что стало после разговора.',
        example: 'Клиент согласился на показ.',
        type: String,
    })
    after?: string;

    @ApiPropertyOptional({
        description: 'Почему оценка именно такая.',
        example: 'Договорились о показе, но без даты.',
        type: String,
    })
    why?: string;

    @ApiPropertyOptional({
        description: 'Почему оценка не выше.',
        example: 'Не названа дата показа.',
        type: String,
    })
    whyNotHigher?: string;
}
