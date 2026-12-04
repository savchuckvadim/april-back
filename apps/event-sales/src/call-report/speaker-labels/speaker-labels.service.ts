import { Injectable, Logger, Optional } from '@nestjs/common';
import {
    hasSpeakerLabels,
    TranscriptionStoreService,
    type TranscriptSegment,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { StructuredLlmGateway } from '@lib/llm-gateway';
import type { SpeakerLabelsHint } from '../contracts/call-speaker-labels-hint.contract';
import { CALL_SPEAKER_LABELS_PROMPT_VERSION } from '../contracts/call-speaker-labels.contract';
import { applySpeakerLabels } from './speaker-labels-apply.util';
import { SpeakerLabelsManagerNameService } from './speaker-labels-manager-name.service';
import {
    withoutSpeakerLabels,
    type PreparedTranscriptRow,
    type SpeakerLabeller,
    type SpeakerLabelsMode,
    type SpeakerLabelsSettings,
} from './speaker-labels-row.util';
import {
    runSpeakerLabelsPass,
    type SpeakerLabelsPassSpend,
} from './speaker-labels.pass';

/**
 * Разметка говорящих перед разбором (настройка портала
 * `speakerLabelsEnabled`, по умолчанию выключена): распознавание не
 * подписывает реплики, и без разметки проходы разбора угадывают стороны сами.
 * Сервис готовит строку расшифровки к прогону разбора по режиму
 * (SpeakerLabelsMode): размечает её коротким вызовом модели и сохраняет
 * подписи в ту же строку либо держит их только в памяти; рендер расшифровки
 * печатает «Менеджер:» / «Клиент:», промпты разбора не меняются.
 *
 * Настройка выключена — строка без подписей, даже если они сохранены раньше
 * (выключатель обратим, сохранённое не удаляется). Настройки сервис не
 * читает: их передаёт вызывающий, уже прочитавший их на свой прогон, — с
 * выключенной настройкой пути разбора не делают лишних чтений. Любой сбой — модель,
 * шлюз, неполный ответ, срок, запись в базу — уходит в журнал, строка
 * остаётся без новых подписей, разбор не падает.
 *
 * Подсказка «кто в разговоре» — имя менеджера строки
 * (SpeakerLabelsManagerNameService); проход спрашивает его, только когда
 * идёт к модели, и ждёт не дольше SPEAKER_LABELS_HINT_DEADLINE_MS. Имя
 * уходит лишь во вход модели: в журнал и в сохранённые подписи не попадает.
 *
 * `@Injectable` без bitrix-состояния: всё, что нужно звонку, — аргументы.
 */
@Injectable()
export class SpeakerLabelsService implements SpeakerLabeller {
    private readonly logger = new Logger(SpeakerLabelsService.name);

    constructor(
        private readonly llm: StructuredLlmGateway,
        private readonly transcriptionStore: TranscriptionStoreService,
        @Optional()
        private readonly managerNames?: SpeakerLabelsManagerNameService,
    ) {}

    /**
     * `settings` — настройки портала, уже прочитанные вызывающим на свой
     * прогон (сам сервис их не читает); нет или разметка выключена — строка
     * без подписей.
     */
    async prepareRow(
        row: TranscriptionPipelineView,
        domain: string,
        mode: SpeakerLabelsMode,
        settings?: SpeakerLabelsSettings,
    ): Promise<PreparedTranscriptRow> {
        if (mode === 'none' || !settings?.speakerLabelsEnabled) {
            return { row: withoutSpeakerLabels(row), completions: [] };
        }
        const segments = row.segments;
        if (
            mode === 'stored' ||
            !segments?.length ||
            hasSpeakerLabels(segments)
        ) {
            return { row, completions: [] };
        }

        return this.label(row, segments, domain, settings, mode === 'persist');
    }

    /** Разметка строки без подписей; сохранение — только в режиме persist. */
    private async label(
        row: TranscriptionPipelineView,
        segments: TranscriptSegment[],
        domain: string,
        settings: SpeakerLabelsSettings,
        persist: boolean,
    ): Promise<PreparedTranscriptRow> {
        const title = `Разметка говорящих (${domain}, расшифровка ${row.id}, задание ${CALL_SPEAKER_LABELS_PROMPT_VERSION})`;
        const pass = await runSpeakerLabelsPass(this.llm, {
            domain,
            segments,
            ownOrgNames: settings.ownOrgNames,
            model: settings.deepAnalysisModel ?? undefined,
            hintOf: () => this.hintOf(row, domain),
        });
        const unchanged = { row, completions: pass.completions };
        // Окна и данный срок — по журналу видно, почему проход не уложился.
        const spend = describeSpend(pass);
        if (!pass.ok) {
            this.logger.warn(
                `${title} не выполнена — разбор идёт без подписей: ${pass.reason}; ${spend}`,
            );
            return unchanged;
        }
        const labelled = applySpeakerLabels(segments, pass.labels);
        // Сколько фраз и сегментов осталось без подписи — по журналу видно,
        // как часто склейка и модель оставляют реплики неразмеченными.
        const counts = `фраз ${pass.units} (без подписи ${pass.unknownUnits}), сегментов: ${describeCounts(labelled)}, ${spend}`;
        if (!hasSpeakerLabels(labelled)) {
            this.logger.log(
                `${title}: модель не определила ни одной стороны — подписей нет; ${counts}`,
            );
            return unchanged;
        }
        if (persist && !(await this.save(row, labelled, title))) {
            return unchanged;
        }
        this.logger.log(
            `${title}${persist ? '' : ' (только на этот прогон)'}: ${counts}`,
        );

        return {
            row: { ...row, segments: labelled },
            completions: pass.completions,
        };
    }

    /** Подсказка — имя менеджера строки; источника нет или имени нет — без подсказки. */
    private async hintOf(
        row: TranscriptionPipelineView,
        domain: string,
    ): Promise<SpeakerLabelsHint | null> {
        const managerName = await this.managerNames?.managerNameOf(
            domain,
            row.userId,
        );

        return managerName ? { managerName } : null;
    }

    /**
     * Подписи в строку — только если её не переписали, пока шла разметка
     * (повторное распознавание двигает updated_at). Сбой базы — false.
     */
    private async save(
        row: TranscriptionPipelineView,
        labelled: TranscriptSegment[],
        title: string,
    ): Promise<boolean> {
        try {
            const saved = await this.transcriptionStore.saveSegments(
                row.id,
                labelled,
                row.updatedAt,
            );
            if (!saved) {
                this.logger.warn(
                    `${title}: строку переписали, пока шла разметка (повторное распознавание) — подписи не сохранены`,
                );
            }
            return saved;
        } catch (error) {
            this.logger.warn(
                `${title}: подписи не сохранены — ${(error as Error).message}`,
            );
            return false;
        }
    }
}

/** Для журнала: сколько реплик у каждой стороны. */
function describeCounts(segments: readonly TranscriptSegment[]): string {
    const count = (speaker: TranscriptSegment['speaker']): number =>
        segments.filter(segment => segment.speaker === speaker).length;

    return `менеджер ${count('manager')}, клиент ${count('client')}, не определено ${count('unknown')} из ${segments.length}`;
}

/** Для журнала: запросы из запаса, окна и срок, данный проходу. */
function describeSpend({
    requests,
    windows,
    limits,
}: SpeakerLabelsPassSpend): string {
    return `запросов ${requests} из ${limits.maxRequests}, окон ${windows}, срок ${Math.round(limits.deadlineMs / 1000)} с`;
}
