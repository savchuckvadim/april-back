import {
    hasSpeakerLabels,
    withoutSpeakerLabels,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import type { StructuredLlmResponse } from '@lib/llm-gateway';

/**
 * Строка расшифровки для путей разбора: какие подписи говорящих видит модель
 * в этом прогоне. Чистые функции и типы: без DI, Bitrix и Prisma.
 */

/**
 * Режим подписей для одного прогона:
 * - `persist` — разметить, если подписей нет, и сохранить их в строку
 *   (штатный разбор, переразбор, догон);
 * - `memory` — разметить только на этот прогон, ничего не записывая
 *   (проверки из админки); сохранённые подписи берутся как есть;
 * - `stored` — без модели: сохранённые подписи как есть, нет — без подписей;
 * - `none` — без подписей вовсе (прогон опирается на прежние проходы по
 *   тексту без подписей).
 * Настройка портала выключена — в любом режиме без подписей, даже если они
 * сохранены (сохранённые не удаляются).
 */
export type SpeakerLabelsMode = 'persist' | 'memory' | 'stored' | 'none';

/** Строка, как её увидит модель, и ответы модели разметки с расходом. */
export interface PreparedTranscriptRow {
    row: TranscriptionPipelineView;
    completions: StructuredLlmResponse[];
}

/** Подготовка строки по режиму — как её видят пути разбора. */
export interface SpeakerLabeller {
    prepareRow(
        row: TranscriptionPipelineView,
        domain: string,
        mode: SpeakerLabelsMode,
    ): Promise<PreparedTranscriptRow>;
}

/**
 * Строка без подписей говорящих (для рендера модели). Подписей нет — та же
 * строка (тот же объект): с выключенной разметкой всё как раньше. Общая
 * функция call-lib — ей же пользуется страница звонка.
 */
export { withoutSpeakerLabels };

/** Есть ли сегменты у записи (запись без сегментов в проверке подписей не участвует). */
const hasSegments = (row: TranscriptionPipelineView): boolean =>
    (row.segments?.length ?? 0) > 0;

/**
 * Записи разговора с подписями «всё или ничего»: подписи остаются, только
 * если они есть у КАЖДОЙ записи с сегментами (одна не разметилась —
 * разговор без подписей у всех записей, иначе модель видела бы полразговора
 * с подписями, а метка говорила бы «с подписями»). Подписей нет ни у одной
 * — те же записи.
 */
export function consistentSpeakerLabels(
    rows: readonly TranscriptionPipelineView[],
): TranscriptionPipelineView[] {
    const withSegments = rows.filter(hasSegments);
    const labelled = withSegments.filter(row => hasSpeakerLabels(row.segments));
    if (labelled.length === 0 || labelled.length === withSegments.length) {
        return [...rows];
    }

    return rows.map(row => withoutSpeakerLabels(row));
}

/**
 * Строка по режиму для путей, где разметка может быть не подключена (тесты,
 * сборки без сервиса): разметки нет или у строки нет домена — строка как
 * есть, без ответов модели.
 */
export function preparedRowOf(
    labeller: SpeakerLabeller | undefined,
    row: TranscriptionPipelineView,
    mode: SpeakerLabelsMode,
    domain: string | null = row.domain,
): Promise<PreparedTranscriptRow> {
    return labeller && domain
        ? labeller.prepareRow(row, domain, mode)
        : Promise.resolve({ row, completions: [] });
}
