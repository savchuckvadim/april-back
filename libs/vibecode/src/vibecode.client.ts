import { Inject, Injectable, Logger, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { plainToInstance } from 'class-transformer';
import {
    LLM_INTEGER_SETTING_RULES,
    VENDOR_SETTINGS_READER,
    envOnlyReader,
    integerSettingValue,
    type VendorSettingsReader,
} from '@lib/vendor-settings';
import { delay } from '@lib/shared/lib/utils/delay.util';
import { temperatureField } from './chat-temperature.util';
import { CallSalesAnalysisResultDto } from './dto/call-sales-analysis.dto';
import { CallClassificationResultDto } from './dto/call-classification.dto';
import {
    ANALYSIS_SYSTEM_PROMPT,
    CALL_ANALYSIS_SCHEMA,
} from './contracts/call-analysis.contract';
import {
    classificationSchemaFor,
    CLASSIFICATION_TRANSCRIPT_LIMIT,
    DEFAULT_CLASSIFICATION_SYSTEM_PROMPT,
} from './contracts/call-classification.contract';
import {
    VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS,
    transcriptionRetryDelayMs,
} from './transcription-retry.util';

interface VibecodeTranscriptionResponse {
    text?: string;
    /** Сегменты `verbose_json` (start/end/text); нет — обычный ответ. */
    segments?: unknown;
}

/** Текст и сырые сегменты Whisper; segments null — провайдер их не дал. */
export interface VibecodeTranscriptionDetailed {
    text: string;
    segments: unknown;
}

/**
 * Ответ «формат не принят» на `verbose_json` — 400, 415 или 422: повторяем
 * без формата. Остальные 4xx (401 ключ, 404 модель, 413 размер, 429 лимит)
 * формат не лечит: раньше на них тоже шёл повтор без сегментов, и минутный
 * лимит (429) молча стоил таймкодов (16.11.2026). Отказ 429 повторяется
 * тем же форматом после паузы — см. transcription-retry.util.
 */
export const isTranscriptionFormatRejected = (error: unknown): boolean =>
    /\[(400|415|422)\]/.test((error as Error)?.message ?? '');

interface VibecodeChatCompletionsResponse {
    choices?: { message?: { content?: string } }[];
    /**
     * OpenAI-совместимый учёт токенов. В документации VibeCode поле не
     * описано — читаем защитно: нет поля или не число, значит null.
     */
    usage?: {
        prompt_tokens?: number;
        completion_tokens?: number;
        total_tokens?: number;
    };
    /** Фактическая модель из ответа (может отличаться от запрошенной). */
    model?: string;
}

/** Расход токенов одного вызова chat/completions; null — API поле не вернул. */
export interface VibecodeCompletionUsage {
    promptTokens: number | null;
    completionTokens: number | null;
    totalTokens: number | null;
}

/** Результат strict-JSON вызова вместе с учётом токенов и фактической моделью. */
export interface VibecodeStructuredCompletionWithUsage {
    /** Разобранный JSON по схеме вызывающего (тот же, что отдаёт structuredCompletion). */
    result: unknown;
    usage: VibecodeCompletionUsage;
    /** Модель из ответа API; null — не вернул. */
    model: string | null;
}

/** Опции strict-JSON вызова. */
export interface VibecodeStructuredCompletionOptions {
    /** Модель VibeCode вместо дефолтной (например, из настроек портала). */
    model?: string;
    /**
     * Температура выборки (поле `temperature` тела запроса). Не задана или
     * не конечное число — поля в теле нет, действует температура модели.
     */
    temperature?: number;
}

/** Базовый адрес VibeCode; экспортируется ради чек-листа провайдеров в админке. */
export const VIBECODE_BASE_URL = 'https://vibecode.bitrix24.tech/v1';
/**
 * Модель транскрибации по умолчанию — когда у портала нет своей в настройках
 * AI. С 16.11.2026 Whisper (`bitrix/deepdml/faster-whisper-large-v3-turbo-ct2`)
 * выведен с ИИ-роутера; имя модели уходит в каждом запросе, поэтому старое
 * значение по умолчанию слало бы отключённую модель.
 */
export const VIBECODE_TRANSCRIPTION_MODEL = 'bitrix/bitrixgpt-5.6-transcribe';
/**
 * Модель разбора по умолчанию — когда вызывающий свою не задал. Экспорт —
 * для адаптера шлюза: он помнит, какая модель не принимает температуру.
 */
export const VIBECODE_ANALYSIS_MODEL = 'bitrix/bitrixgpt-5.5';

/** Модель запроса chat/completions: заданная (без пробелов по краям), иначе по умолчанию. */
export const vibecodeAnalysisModel = (model?: string): string =>
    model?.trim() || VIBECODE_ANALYSIS_MODEL;

/**
 * Клиент VibeCode API (vibecode.bitrix24.tech).
 *
 * Ключ — ТОЛЬКО пер-портальный vibeKey из БД (Portal.keys.vibeKey):
 * вызывающие резолвят его через VibeKeyResolverService по domain и
 * передают параметром apiKey в каждый метод. Env-переменной ключа
 * больше нет (BITRIX_VIBE_TEST выпилен 2026-07-23).
 *
 * Срок ответа на разбор — «Настройки приложения» в админке
 * (VIBECODE_ANALYSIS_TIMEOUT_MS, с 11.11.2026), читается на каждом запросе:
 * правка действует в течение минуты без перезапуска; без
 * VendorSettingsModule в приложении — env с тем же именем.
 */
@Injectable()
export class VibeCodeClient {
    private readonly logger = new Logger(VibeCodeClient.name);
    /** Таймаут запроса транскрибации: длинные файлы Whisper обрабатывает минутами. */
    private readonly transcriptionTimeoutMs: number;
    private readonly settings: VendorSettingsReader;

    constructor(
        private readonly configService: ConfigService,
        @Optional()
        @Inject(VENDOR_SETTINGS_READER)
        settings?: VendorSettingsReader,
    ) {
        this.transcriptionTimeoutMs = Number(
            this.configService.get<string>('VIBECODE_TRANSCRIBE_TIMEOUT_MS') ??
                600_000,
        );
        this.settings =
            settings ?? envOnlyReader(key => configService.get<string>(key));
    }

    /**
     * Срок ответа на запрос разбора (chat/completions), мс: настройка из
     * админки, иначе env, иначе 3 минуты; вне 30 с – 5 мин — ближайшая
     * граница. Сбой чтения не роняет запрос — действует значение по умолчанию.
     */
    private async analysisTimeoutMs(): Promise<number> {
        const rule = LLM_INTEGER_SETTING_RULES.VIBECODE_ANALYSIS_TIMEOUT_MS;
        try {
            return integerSettingValue(
                await this.settings.get('VIBECODE_ANALYSIS_TIMEOUT_MS'),
                rule,
            );
        } catch {
            return rule.defaultValue;
        }
    }

    async transcribeAudio(
        buffer: Buffer,
        fileName: string,
        apiKey: string,
    ): Promise<string> {
        return (await this.transcribeAudioDetailed(buffer, fileName, apiKey))
            .text;
    }

    /**
     * Транскрибация с сегментами (`response_format=verbose_json`, П6).
     * Модель, не знающая формата, отвечает 400 / 415 / 422 — тогда один
     * повтор без него. VibeCode занят (429, быстрый сбой сети) — запрос
     * повторяется с короткими паузами (transcription-retry.util).
     * Остальные ошибки, таймауты и 5xx наружу (fallback на Yandex решает
     * роутер, он же сообщает о пропавших таймкодах).
     */
    async transcribeAudioDetailed(
        buffer: Buffer,
        fileName: string,
        apiKey: string,
        model: string = VIBECODE_TRANSCRIPTION_MODEL,
    ): Promise<VibecodeTranscriptionDetailed> {
        try {
            return await this.postTranscriptionWithRetry(
                buffer,
                fileName,
                apiKey,
                'verbose_json',
                model,
            );
        } catch (error) {
            if (!isTranscriptionFormatRejected(error)) throw error;
            this.logger.warn(
                `verbose_json не принят (${(error as Error).message}) — повтор без сегментов`,
            );

            return this.postTranscriptionWithRetry(
                buffer,
                fileName,
                apiKey,
                null,
                model,
            );
        }
    }

    /**
     * Запрос распознавания с повторами, пока VibeCode занят: пауза и новая
     * попытка тем же файлом и форматом. Повторять нечего или повторы
     * кончились — ошибка последней попытки наружу.
     */
    private async postTranscriptionWithRetry(
        buffer: Buffer,
        fileName: string,
        apiKey: string,
        responseFormat: 'verbose_json' | null,
        model: string,
    ): Promise<VibecodeTranscriptionDetailed> {
        for (let retriesDone = 0; ; retriesDone += 1) {
            const startedAt = Date.now();
            try {
                return await this.postTranscription(
                    buffer,
                    fileName,
                    apiKey,
                    responseFormat,
                    model,
                );
            } catch (error) {
                const pauseMs = transcriptionRetryDelayMs({
                    error,
                    retriesDone,
                    elapsedMs: Date.now() - startedAt,
                });
                if (pauseMs === null) throw error;
                this.logger.warn(
                    `Vibecode занят (${fileName}): повтор ${retriesDone + 1} из ` +
                        `${VIBECODE_TRANSCRIPTION_RETRY_DELAYS_MS.length} через ${pauseMs} мс — ` +
                        (error as Error).message,
                );
                await delay(pauseMs);
            }
        }
    }

    /**
     * `model` — из настроек AI портала (vibecodeTranscriptionModel) или из
     * роли маршрута, иначе {@link VIBECODE_TRANSCRIPTION_MODEL}.
     */
    private async postTranscription(
        buffer: Buffer,
        fileName: string,
        apiKey: string,
        responseFormat: 'verbose_json' | null,
        model: string,
    ): Promise<VibecodeTranscriptionDetailed> {
        this.logger.log(
            `Transcribing audio: ${fileName} (${buffer.length} bytes, ${model})`,
        );

        const formData = new FormData();
        formData.append('model', model);
        if (responseFormat !== null) {
            formData.append('response_format', responseFormat);
        }
        formData.append(
            'file',
            new Blob([buffer], { type: 'audio/mpeg' }),
            fileName,
        );

        const response = await fetch(
            `${VIBECODE_BASE_URL}/audio/transcriptions`,
            {
                method: 'POST',
                headers: { Authorization: `Bearer ${apiKey}` },
                body: formData,
                signal: AbortSignal.timeout(this.transcriptionTimeoutMs),
            },
        );

        if (!response.ok) {
            const error = await response.text();
            throw new Error(
                `Vibecode transcription failed [${response.status}]: ${error}`,
            );
        }

        const data = (await response.json()) as VibecodeTranscriptionResponse;
        if (!data.text) {
            throw new Error('Empty transcription result from Vibecode');
        }

        this.logger.log(
            `Transcription done, length: ${data.text.length} chars`,
        );
        return { text: data.text, segments: data.segments ?? null };
    }

    async analyzeTranscript(
        transcript: string,
        apiKey: string,
    ): Promise<CallSalesAnalysisResultDto> {
        this.logger.log('Analyzing transcript with Vibecode LLM');
        const parsed = await this.chatCompletionJson(
            ANALYSIS_SYSTEM_PROMPT,
            `Проанализируй следующую расшифровку звонка:\n\n${transcript}`,
            'call_sales_analysis',
            CALL_ANALYSIS_SCHEMA,
            apiKey,
        );
        return plainToInstance(CallSalesAnalysisResultDto, parsed);
    }

    /**
     * Дешёвая классификация звонка (tier-1): тип звонка + роль собеседника
     * + уверенность. Выполняется в начале конвейера call-report; длинный
     * транскрипт обрезается — для классификации хватает начала разговора.
     *
     * systemPrompt — подменная инструкция классификации (из базы знаний
     * kind='call-classify'); allowedCallTypes — динамический список кодов
     * из реестра типов (общие + клиентские): enum схемы строится из него,
     * иначе — встроенные коды контракта.
     */
    async classifyCall(
        transcript: string,
        systemPrompt: string | undefined,
        apiKey: string,
        allowedCallTypes?: string[],
    ): Promise<CallClassificationResultDto> {
        this.logger.log(
            `Classifying call with Vibecode LLM (${allowedCallTypes?.length ?? 'builtin'} types)`,
        );
        // Длинный разговор: берём НАЧАЛО и КОНЕЦ, а не только начало —
        // презентация, решение и закрытие на дату проявляются ближе к
        // концу, и обрезка по началу превращала их в «другое».
        const trimmed = sampleTranscriptForClassification(
            transcript,
            CLASSIFICATION_TRANSCRIPT_LIMIT,
        );
        const parsed = await this.chatCompletionJson(
            systemPrompt ?? DEFAULT_CLASSIFICATION_SYSTEM_PROMPT,
            `Классифицируй звонок по расшифровке:\n\n${trimmed}`,
            'call_classification',
            this.buildClassificationSchema(allowedCallTypes),
            apiKey,
        );
        return plainToInstance(CallClassificationResultDto, parsed);
    }

    /** Схема классификации с динамическим enum типов из реестра (общая со шлюзом LLM). */
    // (сэмплирование транскрипта — sampleTranscriptForClassification ниже)
    private buildClassificationSchema(
        allowedCallTypes?: string[],
    ): Record<string, unknown> {
        return classificationSchemaFor(allowedCallTypes);
    }

    /**
     * Произвольный strict-JSON вызов: схему и промпт задаёт вызывающий
     * модуль. Нужен там, где состав ответа — предметная область прикладного
     * кода, а не транспорта (глубокий разбор звонка по разделам смарта:
     * коды разделов живут в portal-lib, тянуть его в клиент нельзя).
     */
    async structuredCompletion(
        systemPrompt: string,
        userContent: string,
        schemaName: string,
        schema: Record<string, unknown>,
        apiKey: string,
        options?: VibecodeStructuredCompletionOptions,
    ): Promise<unknown> {
        return this.chatCompletionJson(
            systemPrompt,
            userContent,
            schemaName,
            schema,
            apiKey,
            options,
        );
    }

    /**
     * То же, что structuredCompletion, но вместе с учётом токенов (usage)
     * и моделью из ответа — для записи ais.tokens_count / price
     * (AI-резюме отчёта ОП, план ai-sales-analytics §8). Если VibeCode
     * usage не вернул — null-поля; оценку по длине делает вызывающий.
     */
    async structuredCompletionWithUsage(
        systemPrompt: string,
        userContent: string,
        schemaName: string,
        schema: Record<string, unknown>,
        apiKey: string,
        options?: VibecodeStructuredCompletionOptions,
    ): Promise<VibecodeStructuredCompletionWithUsage> {
        return this.chatCompletionWithUsage(
            systemPrompt,
            userContent,
            schemaName,
            schema,
            apiKey,
            options,
        );
    }

    /** Общий вызов chat/completions со strict JSON-схемой: только разобранный результат. */
    private async chatCompletionJson(
        systemPrompt: string,
        userContent: string,
        schemaName: string,
        schema: Record<string, unknown>,
        apiKey: string,
        options?: VibecodeStructuredCompletionOptions,
    ): Promise<unknown> {
        const { result } = await this.chatCompletionWithUsage(
            systemPrompt,
            userContent,
            schemaName,
            schema,
            apiKey,
            options,
        );
        return result;
    }

    /**
     * Общий вызов chat/completions со strict JSON-схемой ответа + usage/model.
     * Температура — только когда задана конечным числом: без неё тело
     * запроса прежнее, поле не появляется.
     */
    private async chatCompletionWithUsage(
        systemPrompt: string,
        userContent: string,
        schemaName: string,
        schema: Record<string, unknown>,
        apiKey: string,
        options?: VibecodeStructuredCompletionOptions,
    ): Promise<VibecodeStructuredCompletionWithUsage> {
        const body = {
            model: vibecodeAnalysisModel(options?.model),
            messages: [
                { role: 'system', content: systemPrompt },
                { role: 'user', content: userContent },
            ],
            response_format: {
                type: 'json_schema',
                json_schema: {
                    name: schemaName,
                    strict: true,
                    schema,
                },
            },
            ...temperatureField(options?.temperature),
        };

        // AbortSignal.timeout действует и на чтение тела ответа — в try весь
        // обмен. Таймаут — ошибкой с именем схемы и порогом (в журнале шлюза
        // видно, чей вызов не дождался); слово «timeout» оставляет её
        // временной для isTransientLlmError (предохранитель, запасной
        // поставщик). Остальные ошибки — как есть.
        const timeoutMs = await this.analysisTimeoutMs();
        let data: VibecodeChatCompletionsResponse;
        try {
            const response = await fetch(
                `${VIBECODE_BASE_URL}/chat/completions`,
                {
                    method: 'POST',
                    headers: {
                        Authorization: `Bearer ${apiKey}`,
                        'Content-Type': 'application/json',
                    },
                    body: JSON.stringify(body),
                    signal: AbortSignal.timeout(timeoutMs),
                },
            );

            if (!response.ok) {
                const error = await response.text();
                throw new Error(
                    `Vibecode ${schemaName} failed [${response.status}]: ${error}`,
                );
            }

            data = (await response.json()) as VibecodeChatCompletionsResponse;
        } catch (error: unknown) {
            if (!isAbortTimeout(error)) throw error;
            throw new Error(
                `Vibecode ${schemaName} timeout after ${timeoutMs} ms`,
                { cause: error },
            );
        }

        const content = data.choices?.[0]?.message?.content;
        if (!content) {
            throw new Error(`Empty ${schemaName} result from Vibecode`);
        }
        return {
            result: JSON.parse(content) as unknown,
            usage: parseCompletionUsage(data.usage),
            model: typeof data.model === 'string' ? data.model : null,
        };
    }
}

/**
 * Сработал AbortSignal.timeout: fetch и чтение тела отклоняются с
 * DOMException «TimeoutError». Проверка по имени, а не instanceof:
 * DOMException приходит из undici, в jest — из другого realm.
 */
function isAbortTimeout(error: unknown): boolean {
    return (
        typeof error === 'object' &&
        error !== null &&
        'name' in error &&
        error.name === 'TimeoutError'
    );
}

/** Число токенов из ответа: только конечное число, иначе null. */
function toTokenCount(value: unknown): number | null {
    return typeof value === 'number' && Number.isFinite(value) ? value : null;
}

function parseCompletionUsage(
    usage: VibecodeChatCompletionsResponse['usage'],
): VibecodeCompletionUsage {
    return {
        promptTokens: toTokenCount(usage?.prompt_tokens),
        completionTokens: toTokenCount(usage?.completion_tokens),
        totalTokens: toTokenCount(usage?.total_tokens),
    };
}

/**
 * Выжимка длинного транскрипта под лимит классификатора: две трети —
 * начало разговора (кто, зачем, контекст), треть — конец (чем закончили:
 * показ, решение, дата). Середина помечается пропуском.
 */
export function sampleTranscriptForClassification(
    transcript: string,
    limit: number,
): string {
    if (transcript.length <= limit) return transcript;
    const headChars = Math.floor(limit * 0.66);
    const tailChars = limit - headChars;
    return (
        transcript.slice(0, headChars) +
        '\n\n[… середина разговора пропущена …]\n\n' +
        transcript.slice(-tailChars)
    );
}
