import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import type { CloudWhisperProvider } from '@lib/ai-presets';
import { EgressProxyService } from '@lib/egress-proxy';
import {
    VENDOR_SETTINGS_READER,
    envOnlyReader,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import {
    WHISPER_ENV_KEYS,
    type WhisperEndpoint,
    type WhisperEnvSettings,
    whisperEndpointChain,
    whisperEnvSettingsOf,
} from './whisper-env-settings';

export {
    WHISPER_ENV_KEYS,
    type WhisperEndpoint,
    type WhisperEnvSettings,
    whisperEnvSettingsOf,
} from './whisper-env-settings';

/** Текст и сырые сегменты verbose_json; segments null — сервер их не дал. */
export interface WhisperTranscriptionDetailed {
    text: string;
    segments: unknown;
}

/**
 * Итог цепочки: расшифровка и какое облако ответило (Groq, Cloud.ru);
 * null — ответил свой сервер (адрес приложения или Whisper портала).
 */
export interface WhisperChainTranscription
    extends WhisperTranscriptionDetailed {
    cloud: CloudWhisperProvider | null;
}

interface WhisperResponse {
    text?: string;
    segments?: unknown;
}

const DEFAULT_TIMEOUT_MS = 600_000;
const DEFAULT_LANGUAGE = 'ru';

/** Ответ 4xx на verbose_json — формат не поддержан, повторяем без него (как у VibeCode). */
const isClientError = (error: unknown): boolean =>
    /\[4\d\d\]/.test((error as Error)?.message ?? '');

/**
 * Третий транскрибатор: любой OpenAI-совместимый `/audio/transcriptions` —
 * свой сервер (faster-whisper-server, speaches, vLLM-whisper на GPU) или
 * облако по ключу (OpenAI `whisper-1`, Groq `whisper-large-v3-turbo`;
 * зарубежные хосты идут через исходящий прокси @lib/egress-proxy). Общий
 * endpoint приложения — env TRANSCRIPTION_WHISPER_BASE_URL, иначе облака
 * по ключу: Groq и Cloud.ru в порядке настройки, второе — запасом за
 * первым (whisper-env-settings; без адреса и ключей роутер провайдера не
 * видит); у портала может быть свой — роутер передаёт его параметром
 * (настройки AI портала: whisperBaseUrl / whisperModel / whisperApiKey). Последний резерв, когда Яндекс и VibeCode отказали оба,
 * либо основной при режиме whisper (план устойчивости к провайдерам,
 * 28–29.10.2026).
 */
@Injectable()
export class WhisperCompatibleTranscriptionService {
    private readonly logger = new Logger(
        WhisperCompatibleTranscriptionService.name,
    );
    /** Модель по умолчанию — для портала, задавшего только адрес (только env). */
    readonly defaultModel: string;
    private readonly language: string;
    private readonly timeoutMs: number;
    private readonly settings: VendorSettingsReader;

    constructor(
        configService: ConfigService,
        private readonly egress: EgressProxyService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
    ) {
        const read = (key: string): string =>
            (configService.get<string>(key) ?? '').trim();
        this.settings =
            settings ?? envOnlyReader(key => configService.get<string>(key));
        this.defaultModel = whisperEnvSettingsOf(key =>
            configService.get<string>(key),
        ).defaultModel;
        this.language =
            read('TRANSCRIPTION_WHISPER_LANGUAGE') || DEFAULT_LANGUAGE;
        const timeout = Number(read('TRANSCRIPTION_WHISPER_TIMEOUT_MS') || NaN);
        this.timeoutMs =
            Number.isFinite(timeout) && timeout > 0
                ? timeout
                : DEFAULT_TIMEOUT_MS;
    }

    /**
     * Общий endpoint приложения: явный адрес TRANSCRIPTION_WHISPER_* или облако
     * по ключу (Groq, Cloud.ru) — из админки (настройки вендора) либо env; `endpoint` null —
     * не задан, провайдера в маршрутах нет. Читается при каждом звонке:
     * правка в админке действует в течение минуты.
     */
    async envSettings(): Promise<WhisperEnvSettings> {
        const values = await this.settings.getMany(WHISPER_ENV_KEYS);
        return whisperEnvSettingsOf(key => values[key] ?? undefined);
    }

    /**
     * Транскрибация с сегментами; сервер без verbose_json — повтор без них.
     * `endpoint` — свой Whisper портала; не передан — общий endpoint
     * приложения (envSettings). У endpoint'а есть запасной (`fallback`) —
     * он пробуется, когда основной отказал; наружу идёт ошибка последнего.
     * `cloud` — облако звена, которое ответило: по нему расход отличает
     * платный Cloud.ru от бесплатных.
     */
    async transcribeDetailed(
        buffer: Buffer,
        fileName: string,
        endpoint?: WhisperEndpoint | null,
    ): Promise<WhisperChainTranscription> {
        const target =
            endpoint === undefined
                ? (await this.envSettings()).endpoint
                : endpoint;
        if (!target) {
            throw new Error(
                'Whisper-совместимый сервис не настроен: нет TRANSCRIPTION_WHISPER_BASE_URL, GROQ_API_KEY или CLOUDRU_API_KEY (в админке или env) и адреса у портала',
            );
        }
        const chain = whisperEndpointChain(target);
        for (const [index, step] of chain.entries()) {
            try {
                const detailed = await this.transcribeWith(
                    buffer,
                    fileName,
                    step,
                );
                return { ...detailed, cloud: step.cloud ?? null };
            } catch (error) {
                const next = chain[index + 1];
                if (!next) throw error;
                this.logger.warn(
                    `Whisper (${step.model}) отказал — пробую запасной (${next.model}): ${(error as Error).message}`,
                );
            }
        }
        throw new Error("Whisper: цепочка endpoint'ов пуста");
    }

    /** Один endpoint: с сегментами, при отказе формата — без них. */
    private async transcribeWith(
        buffer: Buffer,
        fileName: string,
        endpoint: WhisperEndpoint,
    ): Promise<WhisperTranscriptionDetailed> {
        try {
            return await this.post(buffer, fileName, 'verbose_json', endpoint);
        } catch (error) {
            if (!isClientError(error)) throw error;
            this.logger.warn(
                `verbose_json не принят (${(error as Error).message}) — повтор без сегментов`,
            );
            return this.post(buffer, fileName, null, endpoint);
        }
    }

    private async post(
        buffer: Buffer,
        fileName: string,
        responseFormat: 'verbose_json' | null,
        endpoint: WhisperEndpoint,
    ): Promise<WhisperTranscriptionDetailed> {
        const where = `Whisper (${endpoint.model})`;
        const formData = new FormData();
        formData.append('model', endpoint.model);
        formData.append('language', this.language);
        if (responseFormat !== null) {
            formData.append('response_format', responseFormat);
        }
        formData.append(
            'file',
            new Blob([buffer], { type: 'audio/mpeg' }),
            fileName,
        );

        let response: Response;
        try {
            // Через исходящий прокси, если хост в списке EGRESS_PROXY_HOSTS
            // (облачный Whisper за рубежом); иначе напрямую.
            response = await this.egress.fetch(
                `${endpoint.baseUrl}/audio/transcriptions`,
                {
                    method: 'POST',
                    headers: endpoint.apiKey
                        ? { Authorization: `Bearer ${endpoint.apiKey}` }
                        : {},
                    body: formData,
                    signal: AbortSignal.timeout(this.timeoutMs),
                },
            );
        } catch (error) {
            throw new Error(
                `${where}: сеть или таймаут — ${(error as Error).message}`,
            );
        }
        if (!response.ok) {
            const text = await response.text().catch(() => '');
            throw new Error(
                `${where} failed [${response.status}]: ${text.slice(0, 500)}`,
            );
        }
        const data = (await response.json()) as WhisperResponse;
        if (!data.text) throw new Error(`${where}: пустая расшифровка`);
        this.logger.log(`${where}: ${fileName} → ${data.text.length} знаков`);
        return { text: data.text, segments: data.segments ?? null };
    }
}
