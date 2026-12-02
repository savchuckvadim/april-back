import { Injectable, Logger } from '@nestjs/common';
import {
    withoutSpeakerLabels,
    type TranscriptionPipelineView,
} from '@lib/call-lib';
import { PortalAiSettingsService } from '@lib/portal-lib/store/ai-settings/portal-ai-settings.service';

/** Сколько живёт прочитанная настройка портала, мс: страница не читает базу на каждый запрос. */
export const CALL_PAGE_SPEAKER_LABELS_TTL_MS = 60_000;

/** Как страница видит строку расшифровки. */
export type CallPageRowView = (
    row: TranscriptionPipelineView,
) => TranscriptionPipelineView;

/** Строка как есть — подписи говорящих показываются. */
const asIs: CallPageRowView = row => row;

/**
 * Подписи говорящих («Менеджер» / «Клиент») на странице звонка — только
 * пока на портале включена разметка говорящих (настройка AI портала
 * `speakerLabelsEnabled`) в момент просмотра. Выключена или не читается —
 * страница как раньше: у всех реплик говорящий неизвестен, даже если подписи
 * сохранены в расшифровке (выключатель обратим, сохранённое не удаляется).
 *
 * Настройка читается через общий сервис настроек AI портала и держится в
 * памяти CALL_PAGE_SPEAKER_LABELS_TTL_MS на домен. Состояния на запрос нет.
 */
@Injectable()
export class CallPageSpeakerLabelsService {
    private readonly logger = new Logger(CallPageSpeakerLabelsService.name);
    private readonly cache = new Map<
        string,
        { enabled: boolean; until: number }
    >();

    constructor(private readonly settings: PortalAiSettingsService) {}

    /** Включена ли разметка говорящих на портале (с коротким кэшем). */
    async enabled(domain: string): Promise<boolean> {
        const now = Date.now();
        const cached = this.cache.get(domain);
        if (cached && cached.until > now) return cached.enabled;
        const enabled = await this.read(domain);
        this.cache.set(domain, {
            enabled,
            until: now + CALL_PAGE_SPEAKER_LABELS_TTL_MS,
        });

        return enabled;
    }

    /** Вид строки для страницы портала: с подписями или без них. */
    async viewOf(domain: string): Promise<CallPageRowView> {
        return (await this.enabled(domain)) ? asIs : withoutSpeakerLabels;
    }

    private async read(domain: string): Promise<boolean> {
        try {
            const record = await this.settings.getByDomain(domain);
            return record?.speakerLabelsEnabled === true;
        } catch (error) {
            this.logger.warn(
                `Страница звонка (${domain}): настройки AI портала не прочитаны — без подписей говорящих: ${(error as Error).message}`,
            );
            return false;
        }
    }
}
