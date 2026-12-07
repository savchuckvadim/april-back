import { ApiProperty, ApiPropertyOptional } from '@nestjs/swagger';
import {
    CHECKPOINT_DISPUTE_REASONS,
    CHECKPOINT_KINDS,
    CHECKPOINT_SUBJECTS,
    CHECKPOINT_TONES,
    type CheckpointDisputeReason,
    type CheckpointKind,
    type CheckpointSubject,
    type CheckpointTone,
} from '@lib/call-lib';
import {
    CALL_PAGE_CHECKPOINT_STATUSES,
    type CallPageCheckpointStatus,
} from '../call-page.const';
import { CallPageGoalDto, CallPageGroupDto } from './call-page-goal.dto';

/** Блок методики страницы звонка — вынесен из call-page-parts.dto.ts по лимиту файла. */

export class CallPageCheckpointDto {
    @ApiProperty({
        description: 'Пункт методики продаж портала.',
        example: 'Назвал выгоду под потребность клиента',
        type: String,
    })
    title: string;

    @ApiProperty({
        description:
            'Статус пункта: done — выполнен, missed — пропущен, ' +
            'not_applicable — к этому звонку не относится. У пункта-ошибки ' +
            '(kind = error): done — ошибка допущена, missed — ошибки нет.',
        enum: CALL_PAGE_CHECKPOINT_STATUSES,
        example: 'missed',
    })
    status: CallPageCheckpointStatus;

    @ApiProperty({
        description:
            'Статус пункта словами; у пункта-ошибки — «Ошибка допущена» / «Ошибки нет».',
        example: 'Пропущен',
        type: String,
    })
    statusTitle: string;

    @ApiProperty({
        description:
            'Тон пункта для показа, посчитан сервером с учётом вида пункта: ' +
            'good — проверка выполнена или ошибки нет, bad — проверка ' +
            'пропущена или ошибка допущена, neutral — не относится к звонку, ' +
            'не проверен, спорно или ответы модели разошлись. Красить пункт ' +
            'по тону, а не по status.',
        enum: CHECKPOINT_TONES,
        example: 'bad',
    })
    tone: CheckpointTone;

    @ApiProperty({
        description: 'Обязательный ли пункт по методике.',
        example: true,
        type: Boolean,
    })
    mandatory: boolean;

    @ApiProperty({
        description: 'Цитата из разговора, подтверждающая статус.',
        example: '«Это позволит вам не держать штатного юриста»',
        type: String,
        nullable: true,
    })
    quote: string | null;

    @ApiProperty({
        description:
            'Подсветка пункта в расшифровке (id из `highlights`); null — ' +
            'подсветки нет.',
        example: 'methodology-3',
        type: String,
        nullable: true,
    })
    highlightId: string | null;

    @ApiPropertyOptional({
        description:
            'Вид пункта; есть только у ошибки (error) — пункт называет ошибку ' +
            'менеджера, «выполнен» значит «ошибка допущена». Нет — обычный пункт.',
        enum: CHECKPOINT_KINDS,
        example: 'error',
    })
    kind?: CheckpointKind;

    @ApiPropertyOptional({
        description:
            'Чьи слова в цитате; есть только у пункта о клиенте (client). ' +
            'Нет — слова менеджера.',
        enum: CHECKPOINT_SUBJECTS,
        example: 'client',
    })
    subject?: CheckpointSubject;

    @ApiPropertyOptional({
        description:
            'Пункт не проверен из-за сбоя запроса к модели: статус ' +
            'not_applicable, подпись «Не проверено из-за сбоя». Нет — проверен.',
        type: Boolean,
        enum: [true],
        example: true,
    })
    unchecked?: true;

    @ApiPropertyOptional({
        description:
            'Вердикт «выполнен» спорный (проверка вердиктов методики): ' +
            'подпись статуса «Спорно», тон neutral; пункт не засчитывается и ' +
            'не штрафует. Нет — вердикт не оспорен.',
        type: Boolean,
        enum: [true],
        example: true,
    })
    disputed?: true;

    @ApiPropertyOptional({
        description:
            'Коды причин «спорно» (есть вместе с disputed): quote_not_found — ' +
            'цитата не нашлась в разговоре, wrong_speaker — слова другой ' +
            'стороны, quote_not_proving — цитата не доказывает пункт, ' +
            'facts_conflict — в итогах разговора записано иначе.',
        enum: CHECKPOINT_DISPUTE_REASONS,
        isArray: true,
        example: ['wrong_speaker'],
    })
    disputeReasons?: CheckpointDisputeReason[];

    @ApiPropertyOptional({
        description:
            'Причины «спорно» словами для показа, в том же порядке (есть ' +
            'вместе с disputed).',
        type: [String],
        example: ['В цитате слова другой стороны'],
    })
    disputeTitles?: string[];

    @ApiPropertyOptional({
        description:
            'Пункт-правило не оценён: его условие — спорный пункт. Статус ' +
            'not_applicable, подпись «Не оценено: зависит от спорного ' +
            'пункта», в счёт не входит. Нет — оценён.',
        type: Boolean,
        enum: [true],
        example: true,
    })
    dependsOnDisputed?: true;

    @ApiPropertyOptional({
        description:
            'Ответы модели по пункту разошлись (голосование трёх попыток) — ' +
            'вердикта нет: подпись статуса «Не определить: ответы разошлись», ' +
            'тон neutral, как у спорного; пункт не засчитывается и не ' +
            'штрафует. Нет — вердикт есть.',
        type: Boolean,
        example: true,
    })
    unstable?: boolean;

    @ApiPropertyOptional({
        description:
            'Пункт не засчитан из-за найденной ошибки (взаимоисключение): ' +
            'формулировка этой ошибки; статус missed, цитаты нет. Нет — ' +
            'пункт не исключён.',
        example: 'Позвонил по обратной связи вместо решения',
        type: String,
    })
    excludedByTitle?: string;

    @ApiPropertyOptional({
        description:
            'Код группы пункта (раскладка «от цели»); название — в groups ' +
            'методики. Нет — пункт без группы или у методики не заведены ' +
            'цели и названия групп.',
        example: 'needs',
        type: String,
    })
    group?: string;

    @ApiPropertyOptional({
        description:
            'Короткое название пункта (бейдж) для раскладки «от цели»; нет — ' +
            'не задано или у методики не заведены цели и названия групп.',
        example: 'Потребности подтверждены',
        type: String,
    })
    badge?: string;
}

export class CallPageMethodologyDto {
    @ApiProperty({
        description:
            'Название методики продаж, по которой проверен звонок, — имя для ' +
            'людей: «Методика Полянского», своя — «Методика «Название»».',
        example: 'Методика Полянского',
        type: String,
    })
    title: string;

    @ApiProperty({
        description:
            'Сколько пунктов методики выполнено (без пунктов-ошибок); null — ' +
            'число в сводке методики выключено видом разбора портала.',
        example: 7,
        type: Number,
        nullable: true,
    })
    checkpointsDone: number | null;

    @ApiProperty({
        description:
            'Сколько пунктов методики относится к этому звонку (без ' +
            'пунктов-ошибок); null — число в сводке методики выключено видом ' +
            'разбора портала.',
        example: 11,
        type: Number,
        nullable: true,
    })
    checkpointsTotal: number | null;

    @ApiPropertyOptional({
        description:
            'Сколько ошибок из методики допущено; есть, только когда у ' +
            'методики есть пункты-ошибки для этого звонка и число в сводке ' +
            'методики не выключено видом разбора портала.',
        example: 1,
        type: Number,
    })
    errorsFound?: number;

    @ApiPropertyOptional({
        description:
            'Сколько ошибок из методики проверено на этом звонке (без «не ' +
            'относится»); есть вместе с errorsFound.',
        example: 4,
        type: Number,
    })
    errorsChecked?: number;

    @ApiPropertyOptional({
        description:
            'Сколько пунктов «спорно» — вердикт ненадёжен, они не входят ни ' +
            'в выполненные, ни в применимые; есть, только когда такие пункты ' +
            'есть и число в сводке методики не выключено видом разбора портала.',
        example: 2,
        type: Number,
    })
    checkpointsDisputed?: number;

    @ApiProperty({
        description:
            'Сведение о связках «потребность — свойство — выгода» в ' +
            'презентации; null — методика их не считает или число в сводке ' +
            'методики выключено видом разбора портала.',
        example: 'Полных связок в презентации: 1 из 3 нужных',
        type: String,
        nullable: true,
    })
    spiralsNote: string | null;

    @ApiProperty({
        description: 'Пункты методики со статусами и цитатами.',
        type: [CallPageCheckpointDto],
    })
    checkpoints: CallPageCheckpointDto[];

    @ApiPropertyOptional({
        description:
            'Группы пунктов в порядке первого появления в списке пунктов; ' +
            'поле есть, только когда хотя бы у одной группы пунктов звонка ' +
            'есть название, иначе поля нет и список пунктов плоский.',
        type: [CallPageGroupDto],
    })
    groups?: CallPageGroupDto[];

    @ApiPropertyOptional({
        description:
            'Блок цели звонка; есть, только когда в разборе посчитана цель ' +
            '(у типа звонка в методике заведена цель).',
        type: CallPageGoalDto,
    })
    goal?: CallPageGoalDto;
}
