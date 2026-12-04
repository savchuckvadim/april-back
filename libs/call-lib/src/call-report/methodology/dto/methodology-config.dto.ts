import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    CHECKPOINT_BADGE_MAX_LENGTH,
    CHECKPOINT_EVIDENCE_KINDS,
    CHECKPOINT_GROUP_DEFAULT,
    CHECKPOINT_KIND_DEFAULT,
    CHECKPOINT_KINDS,
    CHECKPOINT_SUBJECT_DEFAULT,
    CHECKPOINT_SUBJECTS,
    METHODOLOGY_CAP_TARGETS,
    METHODOLOGY_CONDITION_OPS,
    METHODOLOGY_FACT_FIELDS,
    METHODOLOGY_GROUPS_MAX,
    METHODOLOGY_PASS_MODE_DEFAULT,
    METHODOLOGY_PASS_MODES,
    type CheckpointEvidenceKind,
    type CheckpointKind,
    type CheckpointSubject,
    type MethodologyPassMode,
    type Methodology,
    type MethodologyAnchors,
    type MethodologyCap,
    type MethodologyCapTarget,
    type MethodologyCheckpoint,
    type MethodologyCondition,
    type MethodologyConditionOp,
    type MethodologyFactField,
    type MethodologyFactValue,
    type MethodologyRelevance,
    type MethodologySpirals,
} from '../methodology.types';
import type { MethodologyVerify } from '../methodology-verify.types';
import {
    MethodologyCheckpointStabilityDto,
    MethodologyStabilityFieldsDto,
} from './methodology-stability-config.dto';

/**
 * Swagger-описание конфига методики для генерируемого клиента админки:
 * форма раздела «Методики» правит именно эти поля. Проверку делает
 * валидатор call-lib (parseMethodology) — class-validator здесь не нужен,
 * классы только описывают форму и реализуют доменные типы.
 */

/** Условие ограничителя или правила пункта. */
export class MethodologyConditionDto implements MethodologyCondition {
    @ApiProperty({
        description:
            'Операция: is / not — равенство; empty / not_empty — пусто; ' +
            'lt / lte / gt / gte — числа; above_norm / within_norm — против ' +
            'нормы типа; checkpoint_missed / checkpoint_done — статус пункта.',
        enum: METHODOLOGY_CONDITION_OPS,
        example: 'is',
    })
    op: MethodologyConditionOp;

    @ApiPropertyOptional({
        description: 'Факт разбора (для всех операций, кроме checkpoint_*).',
        enum: METHODOLOGY_FACT_FIELDS,
        example: 'needsFound',
    })
    field?: MethodologyFactField;

    @ApiPropertyOptional({
        description:
            'Значение сравнения для is / not / lt / lte / gt / gte (true/false, число, строка или null).',
        example: false,
        oneOf: [{ type: 'boolean' }, { type: 'number' }, { type: 'string' }],
        nullable: true,
    })
    value?: MethodologyFactValue;

    @ApiPropertyOptional({
        description: 'Код пункта для checkpoint_missed / checkpoint_done.',
        example: 'pres.needs_confirmed',
        type: String,
    })
    checkpoint?: string;
}

/** Чек-пункт методики; `fail`, `excludedBy` и `applicable` — methodology-stability-config.dto. */
export class MethodologyCheckpointDto
    extends MethodologyCheckpointStabilityDto
    implements MethodologyCheckpoint
{
    @ApiProperty({
        description: 'Код пункта: латиница, точка, подчёркивание, дефис.',
        example: 'pres.needs_confirmed',
        type: String,
    })
    code: string;

    @ApiProperty({
        description: 'Формулировка, которую менеджер увидит дословно.',
        example: 'Резюмировал потребности вслух',
        type: String,
    })
    title: string;

    @ApiProperty({
        description: 'Типы звонков пункта (коды справочника).',
        example: ['presentation'],
        type: [String],
    })
    types: Methodology['types'];

    @ApiProperty({
        description:
            'Подтверждение: quote — нужна дословная цитата, fact — факт разговора.',
        enum: CHECKPOINT_EVIDENCE_KINDS,
        example: 'quote',
    })
    evidence: CheckpointEvidenceKind;

    @ApiProperty({
        description: 'Обязательный пункт входит в долю выполнения.',
        example: true,
        type: Boolean,
    })
    mandatory: boolean;

    @ApiPropertyOptional({
        description: 'Подсказка модели, менеджеру не показывается.',
        example: 'Запрещённые открывашки — в регламенте.',
        type: String,
    })
    hint?: string;

    @ApiPropertyOptional({
        description: 'Продукт, к которому привязан пункт.',
        example: 'garant',
        type: String,
    })
    product?: string;

    @ApiPropertyOptional({
        description:
            'Короткое название бейджа-фильтра в списке разборов (до 28 знаков); не задано — показывается формулировка пункта.',
        example: 'Три спирали',
        type: String,
        maxLength: CHECKPOINT_BADGE_MAX_LENGTH,
    })
    badge?: string;

    @ApiPropertyOptional({
        description:
            'Бейдж виден в строке фильтров сразу; остальные добавляются выбором из списка. На разбор не влияет.',
        example: true,
        type: Boolean,
    })
    badgeMain?: boolean;

    @ApiPropertyOptional({
        description:
            'Пункт о завершении разговора (резюме договорённостей, следующий шаг, прощание): при обрыве связи пропуск не засчитывается — «пропущен» становится «не применимо».',
        example: true,
        type: Boolean,
    })
    ending?: boolean;

    @ApiPropertyOptional({
        description:
            'Правило кода (все условия — И): пункт считается по фактам, у модели не спрашивается.',
        type: [MethodologyConditionDto],
    })
    rule?: MethodologyConditionDto[];

    @ApiPropertyOptional({
        description:
            'Вид пункта: check — проверка «менеджер сделал» (выполнен — сделал); ' +
            'error — ошибка «менеджер допустил»: формулируется сама ошибка, ' +
            'выполнен — ошибка была (с цитатой), пропущен — не было, не ' +
            'применимо — ситуация не возникла. Ошибки не входят в долю ' +
            'выполнения — у них свои счётчики. Не задан — check.',
        enum: CHECKPOINT_KINDS,
        default: CHECKPOINT_KIND_DEFAULT,
        example: 'error',
    })
    kind?: CheckpointKind;

    @ApiPropertyOptional({
        description:
            'Чьи слова подтверждают пункт: manager — цитата из реплик ' +
            'менеджера; client — пункт о том, что сказал клиент, цитата — ' +
            'реплика клиента, слова менеджера не считаются. Не задан — manager.',
        enum: CHECKPOINT_SUBJECTS,
        default: CHECKPOINT_SUBJECT_DEFAULT,
        example: 'client',
    })
    subject?: CheckpointSubject;

    @ApiPropertyOptional({
        description:
            'Группа пунктов для режима passMode = groups (код: латиница, ' +
            'цифры, точка, подчёркивание, дефис; «spirals» занят): каждая ' +
            'группа — отдельный запрос к модели. Не задана — группа ' +
            `«${CHECKPOINT_GROUP_DEFAULT}». В режиме single не действует.`,
        example: 'pres.demo',
        type: String,
    })
    group?: string;
}

/** Ограничитель оценки. */
export class MethodologyCapDto implements MethodologyCap {
    @ApiProperty({
        description: 'Код ограничителя.',
        example: 'cold.no_price',
        type: String,
    })
    code: string;

    @ApiProperty({
        description: 'Формулировка для карточки «оценка ограничена: …».',
        example: 'холодный: обсуждал стоимость до показа',
        type: String,
    })
    title: string;

    @ApiPropertyOptional({
        description: 'Типы звонков, где действует; нет — все типы методики.',
        example: ['cold'],
        type: [String],
    })
    types?: Methodology['types'];

    @ApiProperty({
        description: 'Условия срабатывания (все — И).',
        type: [MethodologyConditionDto],
    })
    when: MethodologyConditionDto[];

    @ApiProperty({
        description: 'Что ограничивается: раздел или total — итоговая оценка.',
        enum: METHODOLOGY_CAP_TARGETS,
        example: 'PRICE',
    })
    target: MethodologyCapTarget;

    @ApiProperty({
        description: 'Потолок оценки по шкале 1–10.',
        example: 6,
        type: Number,
    })
    max: number;
}

/** Спирали презентации. */
export class MethodologySpiralsDto implements MethodologySpirals {
    @ApiProperty({
        description: 'Считать ли спирали.',
        example: true,
        type: Boolean,
    })
    enabled: boolean;

    @ApiProperty({
        description: 'Минимум полных витков.',
        example: 3,
        type: Number,
    })
    minFull: number;

    @ApiProperty({
        description: 'Типы звонков, где считаются.',
        example: ['presentation'],
        type: [String],
    })
    types: Methodology['types'];
}

/** Проверка вердиктов: «выполнен» без надёжного доказательства — «спорно». */
export class MethodologyVerifyDto implements MethodologyVerify {
    @ApiPropertyOptional({
        description:
            'Вдобавок к проверкам по расшифровке спрашивать модель, ' +
            'доказывает ли цитата пункт сама по себе: один короткий запрос ' +
            'на разбор без расшифровки (больше 25 пунктов — несколько). ' +
            'Не доказывает — пункт «спорно» с причиной quote_not_proving. ' +
            'Не задано или false — только проверки по расшифровке.',
        type: Boolean,
        example: true,
        default: false,
    })
    quotes?: boolean;
}

/** Конфиг методики целиком; groupTitles и goals — methodology-goal-config.dto, passVotes — methodology-stability-config.dto. */
export class MethodologyConfigDto
    extends MethodologyStabilityFieldsDto
    implements Methodology
{
    @ApiProperty({
        description: 'Код методики: латиница, цифры, дефис, 2–64 знака.',
        example: 'garant-own',
        type: String,
    })
    code: string;

    @ApiProperty({
        description: 'Название.',
        example: 'Своя методика',
        type: String,
    })
    title: string;

    @ApiProperty({
        description: 'Версия major.minor.patch; меняется при правке пунктов.',
        example: '1.0.0',
        type: String,
    })
    version: string;

    @ApiProperty({
        description: 'Типы звонков методики.',
        example: ['presentation', 'refine'],
        type: [String],
    })
    types: Methodology['types'];

    @ApiProperty({
        description: 'Короткие правила методики для промпта.',
        example: ['Цену в холодном звонке не обсуждаем.'],
        type: [String],
    })
    principles: string[];

    @ApiProperty({
        description: 'Чек-пункты.',
        type: [MethodologyCheckpointDto],
    })
    checkpoints: MethodologyCheckpointDto[];

    @ApiProperty({
        description: 'Ограничители оценки.',
        type: [MethodologyCapDto],
    })
    caps: MethodologyCapDto[];

    @ApiProperty({
        description: 'Спирали презентации.',
        type: MethodologySpiralsDto,
    })
    spirals: MethodologySpiralsDto;

    @ApiPropertyOptional({
        description:
            'Якоря шкалы: раздел → полоса («1-2» … «9-10») → описание.',
        type: Object,
        example: {
            PRESENTATION: {
                '1-2': 'нет показа',
                '9-10': 'каждый блок по спирали',
            },
        },
    })
    sectionAnchors?: MethodologyAnchors;

    @ApiPropertyOptional({
        description: 'Приоры актуальности разделов по типам, 0–100.',
        type: Object,
        example: { presentation: { PRESENTATION: 100, NEEDS: 70 } },
    })
    relevance?: MethodologyRelevance;

    @ApiPropertyOptional({
        description: 'kind базы знаний → слой: shared или код методики.',
        type: Object,
        example: {
            'presentation-playbook': 'garant-own',
            'product-facts': 'shared',
        },
    })
    knowledge?: Record<string, string>;

    @ApiPropertyOptional({
        description:
            'Как спрашивать модель: single — все пункты типа звонка одним ' +
            'запросом; groups — каждая группа пунктов (поле group) отдельным ' +
            'запросом с той же расшифровкой, спирали — своим запросом; ' +
            `не больше ${METHODOLOGY_GROUPS_MAX} групп на тип звонка. ` +
            'Запрос группы не удался — её пункты «не применимо», код группы ' +
            'в groupsUnchecked итога. Не задан — single.',
        enum: METHODOLOGY_PASS_MODES,
        default: METHODOLOGY_PASS_MODE_DEFAULT,
        example: 'groups',
    })
    passMode?: MethodologyPassMode;

    @ApiPropertyOptional({
        description:
            'Проверка вердиктов. Задан объект (хотя бы пустой) — пункт ' +
            '«выполнен» по ответу модели становится «спорно», если его ' +
            'дословная цитата не нашлась в расшифровке (quote_not_found) или ' +
            'её сказала не та сторона (wrong_speaker); quotes: true — ещё и ' +
            'проверка цитат моделью (quote_not_proving). Спорный пункт хранит ' +
            'статус done, но это «не знаем»: он не засчитывается и не ' +
            'штрафует — ни в выполненных, ни в применимых (только в числе ' +
            'спорных), ограничители и правила на нём не срабатывают; так же ' +
            'у пунктов-ошибок. Короткую или неразличимую цитату, которой нет ' +
            'в расшифровке дословно, проверить нельзя — код пункта в ' +
            'quotesUnchecked. Не задан — проверок нет, разбор прежний.',
        type: MethodologyVerifyDto,
        example: { quotes: true },
    })
    verify?: MethodologyVerifyDto;
}
