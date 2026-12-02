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

/** Параметры приёма разбора поверх обычных. */
export interface AgentAnalysisIntakeOptions {
    /**
     * Не считать замещённые (`superseded`) записи звонка существующими: после
     * повторного распознавания старые классификация и разбор замещены
     * нарочно, и новый разбор пишется рядом, а не отдаёт старую карточку.
     * Без флага замещённая запись без преемника держит идемпотентность.
     */
    ignoreSuperseded?: boolean;
    /**
     * Только в базу: не создавать карточку «AI-анализ звонков» в Битриксе и
     * не писать в таймлайн. Для звонка без сделки и лида, для догона
     * прошлых звонков (30.11.2026) и для портала с выключенными карточками
     * (`createSmartEnabled = false`): запись ais есть, ссылки на карточку нет.
     */
    skipCard?: boolean;
    /**
     * Разбор прислан извне (ручка внешнего агента): метка правил разбора
     * `versions.rules` принимается, только если состоит из известных правил,
     * включённых у портала (AgentAnalysisRulesTagService). Конвейер ставит
     * метку сам и флаг не передаёт.
     */
    verifyRulesTag?: boolean;
}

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
