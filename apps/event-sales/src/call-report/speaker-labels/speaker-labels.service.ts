import { Injectable, Logger } from '@nestjs/common';
import {
    hasSpeakerLabels,
    TranscriptionStoreService,
    type TranscriptSegment,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { describeLlmError, StructuredLlmGateway } from '@lib/llm-gateway';
import { CallReportSettingsService } from '../services/call-report-settings.service';
import { applySpeakerLabels } from './speaker-labels-apply.util';
import { runSpeakerLabelsPass } from './speaker-labels.pass';

/**
 * Разметка говорящих перед разбором (настройка портала
 * `speakerLabelsEnabled`, по умолчанию выключена): распознавание не
 * подписывает реплики, и без разметки проходы разбора угадывают стороны сами.
 * Сервис один раз размечает сегменты строки расшифровки коротким вызовом
 * модели и сохраняет подписи в ту же строку — дальше их видят все проходы
 * (рендер расшифровки печатает «Менеджер:» / «Клиент:»), промпты не меняются.
 *
 * Ничего не делает, если настройка выключена, сегментов нет или подписи уже
 * есть (разметка была раньше). Любой сбой — модель, шлюз, запись в базу —
 * уходит в журнал, а вызывающий получает строку как была: разбор не падает
 * и идёт без подписей, как раньше.
 *
 * `@Injectable` без bitrix-состояния: всё, что нужно звонку, — аргументы.
 */
@Injectable()
export class SpeakerLabelsService {
    private readonly logger = new Logger(SpeakerLabelsService.name);

    constructor(
        private readonly settingsService: CallReportSettingsService,
        private readonly llm: StructuredLlmGateway,
        private readonly transcriptionStore: TranscriptionStoreService,
    ) {}

    /**
     * Строка с подписями говорящих у сегментов. Размечать нечего или не
     * нужно — та же строка (тот же объект); разметка удалась и сохранена —
     * копия строки с размеченными сегментами.
     */
    async ensureSpeakerLabels(
        row: TranscriptionPipelineView,
        domain: string,
    ): Promise<TranscriptionPipelineView> {
        const segments = row.segments;
        if (!segments?.length || hasSpeakerLabels(segments)) return row;
        try {
            const settings = await this.settingsService.resolve(domain);
            if (!settings.speakerLabelsEnabled) return row;
            const { labels, windows } = await runSpeakerLabelsPass(this.llm, {
                domain,
                segments,
                ownOrgNames: settings.ownOrgNames,
                model: settings.deepAnalysisModel ?? undefined,
            });
            const labelled = applySpeakerLabels(segments, labels);
            if (!hasSpeakerLabels(labelled)) {
                this.logger.log(
                    `Разметка говорящих (${domain}, расшифровка ${row.id}): модель не определила ни одной стороны — подписи не сохранены`,
                );
                return row;
            }
            await this.transcriptionStore.saveSegments(row.id, labelled);
            this.logger.log(
                `Разметка говорящих (${domain}, расшифровка ${row.id}): ${describeCounts(labelled)}, запросов ${windows}`,
            );
            return { ...row, segments: labelled };
        } catch (error) {
            this.logger.warn(
                `Разметка говорящих (${domain}, расшифровка ${row.id}) не выполнена — разбор идёт без подписей: ${describeLlmError(error)}`,
            );
            return row;
        }
    }
}

/** Для журнала: сколько реплик у каждой стороны. */
function describeCounts(segments: readonly TranscriptSegment[]): string {
    const count = (speaker: TranscriptSegment['speaker']): number =>
        segments.filter(segment => segment.speaker === speaker).length;

    return `менеджер ${count('manager')}, клиент ${count('client')}, не определено ${count('unknown')} из ${segments.length}`;
}
