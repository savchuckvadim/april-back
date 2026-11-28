import type { TranscriptSegment } from '@lib/call-lib';
import { CallAnalysisBitrixService } from '@lib/call-lib/call-analysis/services/call-analysis-bitrix.service';

/**
 * Общие типы приёма разбора агента — вынесены из intake-сервиса по лимиту
 * файла; их делят оркестратор, загрузчик контекста, маппер и таймлайн.
 */

/**
 * Откуда сверять цитаты и секунды разбора: сегменты и длительность записи
 * либо, при склейке записей в один разговор, всего разговора на общей оси
 * времени. Не передан — по строке записи, как раньше.
 */
export interface AnalysisEvidenceSource {
    /** Сегменты для сверки цитат; null — меток времени нет. */
    segments: TranscriptSegment[] | null;
    /** Длительность для проверки секунд; null — неизвестна. */
    durationSec: number | null;
}

/** Активность звонка из Битрикса; null — не получена или её нет. */
export type AgentCallActivity = Awaited<
    ReturnType<CallAnalysisBitrixService['getActivityById']>
>;

/** Направление звонка по активности телефонии. */
export type AgentCallDirection = 'incoming' | 'outgoing';

/** Итог записи смарт-элемента + контекст для таймлайнов. */
export interface SmartItemWriteResult {
    itemId: number;
    managerId?: number;
    /** Активность звонка (для binding записи и fallback-аудио). */
    activity?: AgentCallActivity;
    /**
     * Поля разбора записались в элемент. false — элемент есть, а частичный
     * update упал (writer ошибку не бросает): ais получит in_report = false,
     * и ночное дописывание полей заберёт карточку.
     */
    fieldsWritten?: boolean;
}

/** Компания/контакт/ответственный CRM-сущности звонка (лид или сделка). */
export interface AgentCrmEntityContext {
    companyId?: number;
    contactId?: number;
    managerId?: number;
}

/** Результаты первичного RAG (GigaChat) по транскрипции. */
export interface AgentGigachatResults {
    resume?: string;
    recomendation?: string;
}
