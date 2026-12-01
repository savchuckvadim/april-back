import { Injectable, Logger } from '@nestjs/common';
import {
    VibeCodeClient,
    VibeKeyResolverService,
    vibecodeAnalysisModel,
    type VibecodeStructuredCompletionOptions,
} from '@lib/vibecode';
import { KeyedConcurrencyLimiter } from '../llm-concurrency.util';
import { LlmGatewaySettingsService } from '../llm-gateway-settings.service';
import { vibecodeConcurrencyOf } from '../llm-gateway-settings.util';
import { LlmTemperatureSupport } from '../llm-temperature-support';
import type {
    LlmSendGuard,
    StructuredLlmAdapter,
    StructuredLlmRequest,
    StructuredLlmResponse,
} from '../structured-llm.types';

/**
 * Опции клиента: модель и температура, только заданные; ни той, ни другой —
 * undefined, как до температуры (вызов клиента не меняется).
 */
function clientOptions(
    model: string | undefined,
    temperature: number | undefined,
): VibecodeStructuredCompletionOptions | undefined {
    if (!model && temperature === undefined) return undefined;
    return {
        ...(model ? { model } : {}),
        ...(temperature === undefined ? {} : { temperature }),
    };
}

/**
 * VibeCode Битрикса (vibecode.bitrix24.tech, модель BitrixGPT): основной
 * провайдер сегодня. Ключ — пер-портальный vibeKey из БД; портал без
 * ключа — «не настроен», и шлюз идёт к запасному провайдеру.
 *
 * Запросы к модели идут через ограничитель (11.11.2026): одновременно не
 * больше заданного на ключ портала (по умолчанию 6) и на процесс (12),
 * остальные ждут слота по очереди. Пределы — «Настройки приложения» в
 * админке, перечитываются на каждом вызове (кэш читателя — минута).
 * Ожидание уходит в `queueMs` ответа — журнал шлюза пишет его отдельно от
 * времени ответа модели.
 *
 * Температура запроса (01.12.2026) — через LlmTemperatureSupport: модель,
 * отказавшая параметру, получает повтор без него в том же слоте.
 */
@Injectable()
export class VibecodeStructuredAdapter implements StructuredLlmAdapter {
    readonly code = 'vibecode' as const;
    /** Один на процесс: адаптер — синглтон модуля шлюза. */
    private readonly limiter = new KeyedConcurrencyLimiter(
        vibecodeConcurrencyOf({}),
    );
    /** Модели, отказавшие температуре (память процесса). */
    private readonly temperature = new LlmTemperatureSupport(
        new Logger(VibecodeStructuredAdapter.name),
    );

    constructor(
        private readonly client: VibeCodeClient,
        private readonly keys: VibeKeyResolverService,
        private readonly settings: LlmGatewaySettingsService,
    ) {}

    async configurationIssue(domain: string): Promise<string | null> {
        try {
            await this.keys.resolve(domain);
            return null;
        } catch (error) {
            return (error as Error).message;
        }
    }

    async complete(
        request: StructuredLlmRequest,
        guard?: LlmSendGuard,
    ): Promise<StructuredLlmResponse> {
        const apiKey = await this.keys.resolve(request.domain);
        this.limiter.setLimits(await this.settings.vibecodeConcurrency());
        const target = {
            provider: this.code,
            model: vibecodeAnalysisModel(request.model),
        };
        // Клиент вызывается только внутри слота: AbortSignal.timeout
        // (срок ответа на разбор) он создаёт в момент fetch, так что таймаут
        // меряет работу модели, а не очередь. Ожидание слота ошибок не
        // бросает — предохранитель шлюза его не видит. Дождавшись слота,
        // спрашиваем шлюз, не встал ли поставщик на паузу, пока мы ждали:
        // встал — запрос не уходит, слот сразу свободен.
        const { value, queueMs } = await this.limiter.run(apiKey, async () => {
            await guard?.beforeSend();
            return this.temperature.send(
                target,
                request.temperature,
                temperature =>
                    this.client.structuredCompletionWithUsage(
                        request.systemPrompt,
                        request.userContent,
                        request.schemaName,
                        request.schema,
                        apiKey,
                        clientOptions(request.model, temperature),
                    ),
            );
        });
        return {
            ...value.value,
            provider: this.code,
            queueMs,
            ...(value.temperature === undefined
                ? {}
                : { temperature: value.temperature }),
        };
    }
}
