import { ApiPropertyOptional } from '@nestjs/swagger';
import { Type } from 'class-transformer';
import {
    ArrayMaxSize,
    IsArray,
    IsBoolean,
    IsIn,
    IsObject,
    IsOptional,
    IsString,
    Matches,
    MaxLength,
    ValidateNested,
} from 'class-validator';
import { IsBooleanFlag } from '@lib/core/decorators/dto/boolean-flag.decorator';
import {
    REPORT_CLIENT_TYPE_COMMERCE_CODES,
    REPORT_VIEW_BREAKDOWN_LIMITS,
    REPORT_VIEW_COLUMN_CODE_PATTERN,
    REPORT_VIEW_COMMON_TAB_NAMES,
    REPORT_VIEW_PLAN_COLUMN_CODES,
    REPORT_VIEW_TAB_CODES,
    REPORT_VIEW_TABLE_HEADERS,
    type ReportViewPlanColumnCode,
    type ReportViewTabCode,
    type ReportViewTableHeader,
} from '@lib/portal-lib/store/app-settings';
import { AiRequestBaseDto } from '../../ai-analytics/dto/ai-request-base.dto';
import {
    PORTAL_VIEW_BADGE_ID_PATTERN,
    PORTAL_VIEW_LIMITS,
    PORTAL_VIEW_MESSAGES,
} from '../portal-view.const';
import type { PortalViewChanges } from '../portal-view.types';
import { PortalViewCallViewChangesDto } from './portal-view-call-view.dto';
import { PortalViewTagColumnDto } from './portal-view-breakdowns.dto';
import { IsReportViewLabels } from './report-view-labels.validator';

/**
 * Флаги вида отчёта портала (группы колонок, быстрые периоды) — через
 * `@IsBooleanFlag`: под глобальным пайпом с неявным приведением голый
 * `@IsBoolean` пропускал строку `"false"` как `true`.
 */
const TABLE_VIEW_FLAG_MESSAGE = {
    message: PORTAL_VIEW_MESSAGES.tableViewFlag,
} as const;

/** Запрос вида отчёта портала: домен и пользователь, от имени которого читают. */
export class PortalViewGetRequestDto extends AiRequestBaseDto {}

/**
 * Запрос сохранения вида отчёта. Меняются только переданные поля; не
 * переданное остаётся как было. Менять может руководитель группы и выше.
 */
export class PortalViewSaveRequestDto
    extends AiRequestBaseDto
    implements PortalViewChanges
{
    @ApiPropertyOptional({
        description:
            'Коды вкладок, которые скрыть у всех на портале (весь список ' +
            'заменяется). Пустой список — показывать все вкладки. Скрыть ' +
            'сразу все вкладки, которые видят все сотрудники ' +
            `(${REPORT_VIEW_COMMON_TAB_NAMES}), нельзя: хотя бы одна из них ` +
            `остаётся. Не больше ${PORTAL_VIEW_LIMITS.tabs} кодов.`,
        type: String,
        isArray: true,
        enum: [...REPORT_VIEW_TAB_CODES],
        maxItems: PORTAL_VIEW_LIMITS.tabs,
        example: ['merged', 'finance'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(PORTAL_VIEW_LIMITS.tabs)
    @IsString({ each: true })
    @IsIn(REPORT_VIEW_TAB_CODES, {
        each: true,
        message: PORTAL_VIEW_MESSAGES.unknownTab,
    })
    tabsHidden?: ReportViewTabCode[];

    @ApiPropertyOptional({
        description:
            'Показывать ли графики в отчёте у всех на портале. false — ' +
            'остаются таблицы.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    chartsEnabled?: boolean;

    @ApiPropertyOptional({
        description:
            'Идентификаторы основных бейджей списка «Разборы звонков» в ' +
            'порядке показа (весь список заменяется): общий бейдж — его id ' +
            'из справочника, пункт методики — «m:» и код пункта. Пустой ' +
            'список — набор по умолчанию. Повторы отбрасываются, неизвестный ' +
            `общий бейдж — ошибка. Не больше ${PORTAL_VIEW_LIMITS.badges} ` +
            'бейджей.',
        type: [String],
        maxItems: PORTAL_VIEW_LIMITS.badges,
        example: ['step_missing', 'signal', 'm:cold.utp_unique'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(PORTAL_VIEW_LIMITS.badges)
    @IsString({ each: true })
    @MaxLength(PORTAL_VIEW_LIMITS.badgeIdLength, { each: true })
    @Matches(PORTAL_VIEW_BADGE_ID_PATTERN, {
        each: true,
        message: PORTAL_VIEW_MESSAGES.badgePattern,
    })
    badgesMain?: string[];

    @ApiPropertyOptional({
        description:
            'Свои названия показателей (весь набор заменяется): ключ — «ev:» ' +
            'и код события, «call:» и бакет звонков, «plan:» и код планового ' +
            'показателя, только из каталога показателей портала ' +
            '(options.indicators), иначе ошибка; значение — название до ' +
            `${PORTAL_VIEW_LIMITS.labelLength} знаков, пробелы по краям ` +
            'обрезаются. Пустая строка убирает своё название показателя, ' +
            'пустой объект сбрасывает все. Не больше ' +
            `${PORTAL_VIEW_LIMITS.labels} записей.`,
        type: 'object',
        additionalProperties: {
            type: 'string',
            maxLength: PORTAL_VIEW_LIMITS.labelLength,
        },
        example: {
            'ev:presentation_plan': 'Назначенная презентация',
            'call:30': 'Разговоры от 30 с',
            'plan:calls_done': 'План',
        },
    })
    @IsOptional()
    @IsReportViewLabels()
    labels?: Record<string, string>;

    @ApiPropertyOptional({
        description:
            'Колонки планов на вкладках «Все» и «События» у всех на портале: ' +
            'true — колонка плана перед своим показателем, в таблице и Excel.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    plansEvents?: boolean;

    @ApiPropertyOptional({
        description:
            'Колонки планов в «Объединённом отчёте» у всех на портале: ' +
            'true — колонка плана перед своим показателем, в таблице и Excel.',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    plansMerged?: boolean;

    @ApiPropertyOptional({
        description:
            'Колонки планов на вкладке «Звонки» у всех на портале: true — ' +
            'колонка плана перед своим бакетом звонков (только в интерфейсе).',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    plansCallings?: boolean;

    @ApiPropertyOptional({
        description:
            'Колонка «Эфирное время» в «Объединённом отчёте» у всех на ' +
            'портале: true — после звонков, в таблице и Excel.',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBoolean()
    airtimeMerged?: boolean;

    @ApiPropertyOptional({
        description:
            'Коды плановых показателей, чью колонку плана не выводить (весь ' +
            'список заменяется): только показатели с фактом в событиях или ' +
            'звонках. Пустой список — выводить все включённые в настройках ' +
            `планов. Повторы отбрасываются. Не больше ${PORTAL_VIEW_LIMITS.planColumns} ` +
            'кодов.',
        type: String,
        isArray: true,
        enum: [...REPORT_VIEW_PLAN_COLUMN_CODES],
        maxItems: PORTAL_VIEW_LIMITS.planColumns,
        example: ['sales_count'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(PORTAL_VIEW_LIMITS.planColumns)
    @IsString({ each: true })
    @IsIn(REPORT_VIEW_PLAN_COLUMN_CODES, {
        each: true,
        message: PORTAL_VIEW_MESSAGES.unknownPlanColumn,
    })
    planColumnsHidden?: ReportViewPlanColumnCode[];

    @ApiPropertyOptional({
        description:
            'Показатели «К исполнению» у всех на портале: true — в таблице ' +
            'событий появляются колонки «К исполнению» (всего, звонок, ' +
            'заявка, презентация) — дела (планы и переносы), назначенные ' +
            'на период по дате следующей коммуникации; false — колонок нет и бэк их не ' +
            'считает, а свои названия этих колонок в том же запросе ' +
            'отбрасываются без ошибки.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    dueEnabled?: boolean;

    @ApiPropertyOptional({
        description:
            'Звонки по решению отдельно у всех на портале: true — в таблице ' +
            'событий после пары «Звонок» появляются колонки «План Звонок по ' +
            'решению» и «Звонок по решению» и плановый показатель «Звонки по ' +
            'решению»; в «Звонке», «Плане» и «Результативных» такие звонки ' +
            'остаются. false — колонок нет и бэк их не считает, а свои ' +
            'названия этих колонок и их плана в том же запросе отбрасываются ' +
            'без ошибки.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    decisionCallsEnabled?: boolean;

    @ApiPropertyOptional({
        description:
            'Колонка «Просрочено (задачи)» у всех на портале: true — в конце ' +
            'таблицы событий число задач группы обзвона со сроком в периоде, ' +
            'закрытых позже срока или не закрытых после срока; false — ' +
            'колонки нет и задачи не читаются, своё название колонки в том ' +
            'же запросе отбрасывается без ошибки.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    tasksOverdueEnabled?: boolean;

    @ApiPropertyOptional({
        description:
            'Подколонки «в т. ч. <признак>» (весь набор заменяется): признак ' +
            'и показатели таблицы событий, за которыми встаёт подколонка — ' +
            'сколько записей показателя отмечены признаком. Пустой список — ' +
            'подколонок нет. Свои названия подколонок, которых в новом ' +
            'наборе нет, отбрасываются без ошибки. Не больше ' +
            `${REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns} признаков.`,
        type: [PortalViewTagColumnDto],
        maxItems: REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns,
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(REPORT_VIEW_BREAKDOWN_LIMITS.tagColumns)
    @ValidateNested({ each: true })
    @Type(() => PortalViewTagColumnDto)
    tagColumns?: PortalViewTagColumnDto[];

    @ApiPropertyOptional({
        description:
            'Показатели с разрезом по типу клиента (весь список заменяется): ' +
            'за каждым встают подколонки «бюджет», «коммерсы» и «прочие». ' +
            'Код колонки событий либо подколонки признака ' +
            '(«call_done__tag__taken_to_work»). Пустой список — разреза нет. ' +
            `Не больше ${REPORT_VIEW_BREAKDOWN_LIMITS.clientTypeSplit} кодов.`,
        type: [String],
        maxItems: REPORT_VIEW_BREAKDOWN_LIMITS.clientTypeSplit,
        example: ['call_done__tag__taken_to_work'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(REPORT_VIEW_BREAKDOWN_LIMITS.clientTypeSplit)
    @IsString({ each: true })
    @MaxLength(REPORT_VIEW_BREAKDOWN_LIMITS.codeLength, { each: true })
    @Matches(REPORT_VIEW_COLUMN_CODE_PATTERN, {
        each: true,
        message: PORTAL_VIEW_MESSAGES.columnCode,
    })
    clientTypeSplit?: string[];

    @ApiPropertyOptional({
        description:
            '«ИП, физлица и адвокаты — коммерция» у всех на портале: true — ' +
            'в разрезе по типу клиента эти записи считаются коммерцией, а ' +
            'вместо «прочих» показывается «тип не задан»; false — как ' +
            'раньше («прочие»). Право — то же, что у разреза по типу клиента.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    clientTypeCommerceMerge?: boolean;

    @ApiPropertyOptional({
        description:
            'Колонки «Взято в работу» у всех на портале: true — в конце ' +
            'таблицы событий «Взято в работу», «Взято в работу: бюджет» и ' +
            '«Взято в работу: коммерсы» (различные клиенты с автоматическим ' +
            'признаком «Взят в работу» за период) и плановый показатель ' +
            '«Взято в работу»; false — ' +
            'колонок нет, свои названия этих колонок и их плана в том же ' +
            'запросе отбрасываются без ошибки.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    takenToWorkEnabled?: boolean;

    @ApiPropertyOptional({
        description:
            'Какие типы клиента «Взято в работу: коммерсы» считает ' +
            'коммерцией (весь список заменяется): commerc — Коммерческие, ' +
            'ip — ИП, fiz — физлица, layer — адвокаты. Пустой список — все ' +
            'четыре.',
        type: String,
        isArray: true,
        enum: [...REPORT_CLIENT_TYPE_COMMERCE_CODES],
        example: ['commerc', 'ip', 'fiz', 'layer'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(REPORT_CLIENT_TYPE_COMMERCE_CODES.length)
    @IsIn([...REPORT_CLIENT_TYPE_COMMERCE_CODES], { each: true })
    takenToWorkCommerceTypes?: string[];

    @ApiPropertyOptional({
        description:
            'Колонка «На решение» у всех на портале: true — в конце таблицы ' +
            'событий число различных сделок с автоматическим признаком «На ' +
            'решение» (первый звонок по решению по сделке после её ' +
            'доработки) за период и ' +
            'плановый показатель «На решение»; false — колонки нет, свои ' +
            'названия колонки и её плана в том же запросе отбрасываются без ' +
            'ошибки.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBoolean()
    sentToDecisionEnabled?: boolean;

    @ApiPropertyOptional({
        description:
            'Вид таблиц по умолчанию у всех на портале, кто не менял свою ' +
            '«Мою таблицу»: true — группы колонок в шапке, false — шапка в ' +
            'одну строку. Меняет только суперпользователь.',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBooleanFlag(TABLE_VIEW_FLAG_MESSAGE)
    tableGroups?: boolean;

    @ApiPropertyOptional({
        description:
            'Вид шапки таблиц по умолчанию у всех на портале, кто не менял ' +
            'свою «Мою таблицу»: полные названия, короткие названия или ' +
            'иконки. Меняет только суперпользователь.',
        type: String,
        enum: [...REPORT_VIEW_TABLE_HEADERS],
        example: 'full',
    })
    @IsOptional()
    @IsIn([...REPORT_VIEW_TABLE_HEADERS], {
        message: PORTAL_VIEW_MESSAGES.tableHeaderMode,
    })
    tableHeaderMode?: ReportViewTableHeader;

    @ApiPropertyOptional({
        description:
            'Быстрые периоды в шапке отчёта KPI у всех на портале: true — ' +
            'кнопки «День / Неделя / Месяц» и стрелки листания, false — ' +
            'шапка как до 15.12 (период задаётся фильтром). Меняет только ' +
            'суперпользователь.',
        type: Boolean,
        example: false,
    })
    @IsOptional()
    @IsBooleanFlag(TABLE_VIEW_FLAG_MESSAGE)
    quickPeriods?: boolean;

    @ApiPropertyOptional({
        description:
            'Колонки таблицы событий по умолчанию (весь список заменяется): ' +
            'коды показателей, которые видит сотрудник, не выбиравший колонки ' +
            'в фильтре. Пустой список — видны все колонки. Не больше ' +
            `${PORTAL_VIEW_LIMITS.columns} кодов. Меняет только суперпользователь.`,
        type: [String],
        maxItems: PORTAL_VIEW_LIMITS.columns,
        example: ['call_done', 'presentation_done'],
    })
    @IsOptional()
    @IsArray()
    @ArrayMaxSize(PORTAL_VIEW_LIMITS.columns)
    @IsString({ each: true })
    @MaxLength(REPORT_VIEW_BREAKDOWN_LIMITS.codeLength, { each: true })
    @Matches(REPORT_VIEW_COLUMN_CODE_PATTERN, {
        each: true,
        message: PORTAL_VIEW_MESSAGES.columnCode,
    })
    defaultColumns?: string[];

    @ApiPropertyOptional({
        description:
            'Применить колонки портала всем: личный выбор колонок, сделанный ' +
            'до этого момента, перестаёт действовать; период и сотрудники в ' +
            'сохранённых фильтрах остаются. false и отсутствие — ничего не ' +
            'делать. Меняет только суперпользователь.',
        type: Boolean,
        example: true,
    })
    @IsOptional()
    @IsBooleanFlag(TABLE_VIEW_FLAG_MESSAGE)
    applyColumnsToAll?: boolean;

    @ApiPropertyOptional({
        description:
            'Вид разбора звонка у всех на портале: раскладка страницы звонка, ' +
            'скрыть оценки, общий разбор по разделам, чек-листы, кому ' +
            'отдавать рекомендации, число в сводке методики. Меняются только ' +
            'переданные поля объекта.',
        type: PortalViewCallViewChangesDto,
    })
    @IsOptional()
    @Type(() => PortalViewCallViewChangesDto)
    @ValidateNested()
    @IsObject({ message: PORTAL_VIEW_MESSAGES.callViewShape })
    callView?: PortalViewCallViewChangesDto;
}
