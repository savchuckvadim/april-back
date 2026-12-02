import { Injectable, Logger } from '@nestjs/common';
import {
    hasSpeakerLabels,
    renderTranscriptWithTimecodes,
    withoutSpeakerLabels,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';

/**
 * Подписи говорящих («Менеджер» / «Клиент») у внешнего агента-аналитика:
 * агент видит их в пакете звонка, только пока на портале включена разметка
 * говорящих (настройка AI портала `speakerLabelsEnabled`). Выключена или не
 * читается — расшифровка без подписей, даже если они сохранены (выключатель
 * обратим, сохранённое не удаляется). По тому же правилу приём ответа агента
 * ставит метку разбора: метка говорит о том, что видела модель.
 *
 * Настройка читается, только если у строки есть подписи: у портала, где
 * разметку не включали, — ни одного лишнего чтения; на пакет — не больше
 * одного. `@Injectable` без bitrix-состояния.
 */
@Injectable()
export class AgentSpeakerLabelsService {
    private readonly logger = new Logger(AgentSpeakerLabelsService.name);

    constructor(private readonly settings: PortalAiSettingsService) {}

    /**
     * Расшифровка для пакета агента: с таймкодами (П6) и подписями по
     * настройке портала; без сегментов — текст записи.
     */
    async transcriptOf(row: TranscriptionPipelineView): Promise<string> {
        const seen = await this.rowOf(row);

        return (
            renderTranscriptWithTimecodes(seen.segments ?? []) ||
            (row.text ?? '')
        );
    }

    /** Строка, как её видит внешний агент: подписей нет — та же строка. */
    async rowOf(
        row: TranscriptionPipelineView,
    ): Promise<TranscriptionPipelineView> {
        if (!hasSpeakerLabels(row.segments)) return row;

        return row.domain && (await this.enabled(row.domain))
            ? row
            : withoutSpeakerLabels(row);
    }

    private async enabled(domain: string): Promise<boolean> {
        try {
            const record = await this.settings.getByDomain(domain);
            return record?.speakerLabelsEnabled === true;
        } catch (error) {
            this.logger.warn(
                `Агент (${domain}): настройки AI портала не прочитаны — без подписей говорящих: ${(error as Error).message}`,
            );
            return false;
        }
    }
}
