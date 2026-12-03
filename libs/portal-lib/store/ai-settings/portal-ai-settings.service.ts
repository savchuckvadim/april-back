import {
    BadRequestException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { PortalRepository } from '../portal.repository';
import { PortalAiSettingsRepository } from './portal-ai-settings.repository';
import {
    AI_LLM_PROVIDER_CODES,
    AI_LLM_TEMPERATURE_RANGE,
    AI_TRANSCRIPTION_MODES,
    isAiLlmTemperature,
    PortalAiSettingsRecord,
    PortalAiSettingsUpdate,
    PortalAiSettingsWithDomain,
    SECRET_MASK,
} from './portal-ai-settings.types';
import {
    isPortalAnalysisRuleCode,
    PORTAL_ANALYSIS_RULE_CODES,
} from './portal-analysis-rules.types';

/** Границы часа суток для ночного окна. */
const MIN_HOUR = 0;
const MAX_HOUR = 23;

/**
 * Настройки AI-конвейера на портал: чтение для конвейера и запись из админки.
 *
 * Сервис НЕ подставляет дефолты — отдаёт ровно то, что лежит в БД, вместе с
 * null'ами. Склейку «БД → env → дефолт кода» делает резолвер на стороне
 * приложения, потому что имена env — его специфика, а не общей библиотеки.
 */
@Injectable()
export class PortalAiSettingsService {
    private readonly logger = new Logger(PortalAiSettingsService.name);

    constructor(
        private readonly repository: PortalAiSettingsRepository,
        private readonly portalRepository: PortalRepository,
    ) {}

    /** Настройки портала; null — строки нет, всё берётся из глобальных. */
    async get(portalId: number): Promise<PortalAiSettingsRecord | null> {
        return this.repository.findByPortalId(portalId);
    }

    /** Настройки по домену — путь конвейера, который знает только домен. */
    async getByDomain(domain: string): Promise<PortalAiSettingsRecord | null> {
        return this.repository.findByDomain(domain);
    }

    /** Порталы с явно включённым конвейером — список для планировщика. */
    async findEnabled(): Promise<PortalAiSettingsWithDomain[]> {
        return this.repository.findEnabled();
    }

    /**
     * Сохранение из админки. Поля вне payload не трогаются, явный null
     * сбрасывает значение на глобальное. Домен резолвится по порталу —
     * дубль в строке настроек нужен конвейеру, который знает только домен.
     */
    async save(
        portalId: number,
        update: PortalAiSettingsUpdate,
    ): Promise<PortalAiSettingsRecord> {
        // Маска секрета из ответа API вернулась обратно — это «не трогать»,
        // а не новый ключ: иначе форма админки затирала бы сохранённый ключ.
        const { whisperApiKey, ...withoutKey } = update;
        const patch = whisperApiKey === SECRET_MASK ? withoutKey : update;
        this.assertValid(patch);
        const domain = await this.requireDomain(portalId);
        const saved = await this.repository.upsert(portalId, domain, patch);
        this.logger.log(
            `Настройки AI портала ${portalId} (${domain}) сохранены: ` +
                `${Object.keys(patch).join(', ') || 'без изменений'}`,
        );
        return saved;
    }

    /** Отметка успешного скана — по ней планировщик считает интервал. */
    async markScanned(portalId: number, scannedAt = new Date()): Promise<void> {
        await this.repository.touchLastScan(portalId, scannedAt);
    }

    /** Домен портала; 404, если портала нет — до записи настроек. */
    private async requireDomain(portalId: number): Promise<string> {
        const portal = await this.portalRepository.findById(portalId);
        if (!portal?.domain) {
            throw new NotFoundException(
                `Портал с id=${portalId} не найден или у него не задан домен`,
            );
        }
        return portal.domain;
    }

    /**
     * Проверки, которые дешевле сделать здесь, чем ловить неверное поведение
     * конвейера потом: отрицательные пороги и часы вне суток.
     */
    private assertValid(update: PortalAiSettingsUpdate): void {
        this.assertProvidersValid(update);
        this.assertAnalysisRulesValid(update);
        const positives: (keyof PortalAiSettingsUpdate)[] = [
            'minDurationSec',
            'windowHours',
            'maxPerRun',
            'staleMinutes',
            'scanIntervalMinutes',
            'nightScanIntervalMinutes',
        ];
        for (const field of positives) {
            const value = update[field];
            if (typeof value === 'number' && value <= 0) {
                throw new BadRequestException(
                    `Значение «${field}» должно быть больше нуля (передано ${value})`,
                );
            }
        }

        for (const field of ['nightStartHour', 'nightEndHour'] as const) {
            const value = update[field];
            if (
                typeof value === 'number' &&
                (value < MIN_HOUR || value > MAX_HOUR)
            ) {
                throw new BadRequestException(
                    `Значение «${field}» должно быть часом суток ${MIN_HOUR}-${MAX_HOUR} (передано ${value})`,
                );
            }
        }

        // Ночное окно имеет смысл только заданным целиком: с одной границей
        // планировщик не сможет определить, наступила ли ночь.
        const startSet =
            update.nightStartHour !== undefined &&
            update.nightStartHour !== null;
        const endSet =
            update.nightEndHour !== undefined && update.nightEndHour !== null;
        if (startSet !== endSet) {
            throw new BadRequestException(
                'Ночное окно задаётся обеими границами: укажите и начало, и конец, либо очистите обе',
            );
        }
    }

    /**
     * Правила разбора — только коды перечня PORTAL_ANALYSIS_RULE_CODES:
     * незнакомый код молча выпал бы при записи, и портал думал бы, что
     * правило включено.
     */
    private assertAnalysisRulesValid(update: PortalAiSettingsUpdate): void {
        const rules: readonly unknown[] = update.analysisRules ?? [];
        const unknown = rules.filter(code => !isPortalAnalysisRuleCode(code));
        if (unknown.length) {
            throw new BadRequestException(
                `Неизвестное правило разбора: ${unknown.map(String).join(', ')} ` +
                    `(допустимы ${PORTAL_ANALYSIS_RULE_CODES.join(', ')})`,
            );
        }
    }

    /**
     * Провайдеры AI на портал: коды порядка LLM и режим транскрибации —
     * только из списков, температура модели — в границах
     * AI_LLM_TEMPERATURE_RANGE, адрес своего Whisper — только http(s). Неверный
     * код молча выпал бы при чтении, и портал считал бы не тем, чем ждут.
     */
    private assertProvidersValid(update: PortalAiSettingsUpdate): void {
        if (Array.isArray(update.llmProviderOrder)) {
            const unknown = update.llmProviderOrder.filter(
                code =>
                    !(AI_LLM_PROVIDER_CODES as readonly string[]).includes(
                        code,
                    ),
            );
            if (unknown.length) {
                throw new BadRequestException(
                    `Неизвестный провайдер LLM: ${unknown.join(', ')} ` +
                        `(допустимы ${AI_LLM_PROVIDER_CODES.join(', ')})`,
                );
            }
        }
        // Температура вне границ молча выпала бы при записи — и портал думал
        // бы, что закрепил её, а запросы шли бы без неё.
        const temperature = update.llmTemperature;
        if (
            temperature !== undefined &&
            temperature !== null &&
            !isAiLlmTemperature(temperature)
        ) {
            const { min, max } = AI_LLM_TEMPERATURE_RANGE;
            throw new BadRequestException(
                `Температура модели должна быть числом от ${min} до ${max} (передано ${String(temperature)})`,
            );
        }
        if (
            typeof update.transcriptionMode === 'string' &&
            !(AI_TRANSCRIPTION_MODES as readonly string[]).includes(
                update.transcriptionMode,
            )
        ) {
            throw new BadRequestException(
                `Неизвестный режим транскрибации «${update.transcriptionMode}» ` +
                    `(допустимы ${AI_TRANSCRIPTION_MODES.join(', ')})`,
            );
        }
        const url = update.whisperBaseUrl?.trim();
        if (url && !/^https?:\/\/\S+$/i.test(url)) {
            throw new BadRequestException(
                'Адрес своего Whisper должен начинаться с http:// или https:// и не содержать пробелов',
            );
        }
    }
}
