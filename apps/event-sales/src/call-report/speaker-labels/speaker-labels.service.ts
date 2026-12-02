import { Injectable, Logger } from '@nestjs/common';
import {
    hasSpeakerLabels,
    TranscriptionStoreService,
    type TranscriptSegment,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { StructuredLlmGateway } from '@lib/llm-gateway';
import {
    CallReportSettingsService,
    type EffectiveCallReportSettings,
} from '../services/call-report-settings.service';
import { applySpeakerLabels } from './speaker-labels-apply.util';
import {
    withoutSpeakerLabels,
    type PreparedTranscriptRow,
    type SpeakerLabeller,
    type SpeakerLabelsMode,
} from './speaker-labels-row.util';
import { runSpeakerLabelsPass } from './speaker-labels.pass';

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
 * (выключатель обратим, сохранённое не удаляется). Любой сбой — модель,
 * шлюз, неполный ответ, срок, запись в базу — уходит в журнал, строка
 * остаётся без новых подписей, разбор не падает.
 *
 * `@Injectable` без bitrix-состояния: всё, что нужно звонку, — аргументы.
 */
@Injectable()
export class SpeakerLabelsService implements SpeakerLabeller {
    private readonly logger = new Logger(SpeakerLabelsService.name);

    constructor(
        private readonly settingsService: CallReportSettingsService,
        private readonly llm: StructuredLlmGateway,
        private readonly transcriptionStore: TranscriptionStoreService,
    ) {}

    async prepareRow(
        row: TranscriptionPipelineView,
        domain: string,
        mode: SpeakerLabelsMode,
    ): Promise<PreparedTranscriptRow> {
        const plain: PreparedTranscriptRow = {
            row: withoutSpeakerLabels(row),
            completions: [],
        };
        if (mode === 'none') return plain;
        const settings = await this.settingsOf(domain);
        if (!settings?.speakerLabelsEnabled) return plain;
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
        settings: EffectiveCallReportSettings,
        persist: boolean,
    ): Promise<PreparedTranscriptRow> {
        const title = `Разметка говорящих (${domain}, расшифровка ${row.id})`;
        const pass = await runSpeakerLabelsPass(this.llm, {
            domain,
            segments,
            ownOrgNames: settings.ownOrgNames,
            model: settings.deepAnalysisModel ?? undefined,
        });
        const unchanged = { row, completions: pass.completions };
        if (!pass.ok) {
            this.logger.warn(
                `${title} не выполнена — разбор идёт без подписей: ${pass.reason}`,
            );
            return unchanged;
        }
        const labelled = applySpeakerLabels(segments, pass.labels);
        // Сколько фраз и сегментов осталось без подписи — по журналу видно,
        // как часто склейка и модель оставляют реплики неразмеченными.
        const counts = `фраз ${pass.units} (без подписи ${pass.unknownUnits}), сегментов: ${describeCounts(labelled)}, запросов ${pass.requests}`;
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

    /** Настройки портала; не прочитались — null (разметка как выключенная). */
    private async settingsOf(
        domain: string,
    ): Promise<EffectiveCallReportSettings | null> {
        try {
            return await this.settingsService.resolve(domain);
        } catch (error) {
            this.logger.warn(
                `Разметка говорящих (${domain}): настройки не прочитаны — без подписей: ${(error as Error).message}`,
            );
            return null;
        }
    }
}

/** Для журнала: сколько реплик у каждой стороны. */
function describeCounts(segments: readonly TranscriptSegment[]): string {
    const count = (speaker: TranscriptSegment['speaker']): number =>
        segments.filter(segment => segment.speaker === speaker).length;

    return `менеджер ${count('manager')}, клиент ${count('client')}, не определено ${count('unknown')} из ${segments.length}`;
}
