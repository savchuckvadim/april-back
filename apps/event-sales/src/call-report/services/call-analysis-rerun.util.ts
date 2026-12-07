/**
 * Вход повторного фокус-разбора и его чистые помощники (вынесено из
 * `call-analysis-rerun.service.ts` по лимиту файла; сервис реэкспортирует
 * всё для прежних импортов): тип задания из записи разбора и режим подписей
 * говорящих для повторного прогона.
 *
 * Без DI, Bitrix и `new Date()`.
 */
import {
    manualCallTypeOf,
    type ReanalysisManualCallType,
} from '@lib/sales-ai-analytics';
import { readSpeakerLabelsMark } from '../../agent-gate/services/agent-analysis-speaker-mark.util';
import type {
    SpeakerLabelsMode,
    SpeakerLabelsSettings,
} from '../speaker-labels/speaker-labels-row.util';
import type { StoredFocusPasses } from './call-focus-stored.util';

export interface CallAnalysisRerunInput {
    transcriptionId: string;
    /** user_result старой записи разбора — источник типа звонка. */
    source: unknown;
    /**
     * Тип задания, заданный вызывающим (тип звонка вручную в переразборе по
     * списку): идёт в фокус-разбор вместо типа из `source`. Не задан — тип
     * из записи (`callTypeOfAnalysis`).
     */
    callType?: ReanalysisManualCallType;
    /** Модель глубокого разбора портала; null — модель провайдера по умолчанию. */
    model: string | null;
    /**
     * Сохранённые ответы проходов неполного разбора (догон): эти проходы
     * заново не вызываются. Не задано — разбор целиком.
     */
    stored?: StoredFocusPasses;
    /**
     * Задание с цитатами (focus-v3.4) — проверка разбора на звонке включает
     * его явно; не задано — по выключателю.
     */
    quoteEvidence?: boolean;
    /**
     * Резать длинный разговор по частям, даже если режим в настройках
     * выключен (проверка из админки). Остальные вызывающие поле не задают —
     * у них решает настройка.
     */
    longParts?: boolean;
    /**
     * Подписи говорящих: persist (по умолчанию) — разметить и сохранить;
     * memory — разметить только на этот прогон (проверка разбора на звонке
     * ничего не пишет); stored / none — без модели и без записи в базу
     * (test-retest повторяет режим исходного разбора). С сохранёнными
     * проходами (`stored`) режим задают они.
     */
    speakerLabels?: SpeakerLabelsMode;
    /**
     * Настройки портала, уже прочитанные вызывающим на свой прогон: разметка
     * их не читает. Не заданы или разметка в них выключена — без подписей.
     */
    speakerLabelsSettings?: SpeakerLabelsSettings;
}

/**
 * Шли ли сохранённые проходы по расшифровке с подписями: их собственная
 * отметка (догон копит проходы неполного прогона вместе с ней), а без неё —
 * метка записи-источника (проходы из того же прогона, что и запись).
 */
export function storedPassesLabelled(
    input: Pick<CallAnalysisRerunInput, 'stored' | 'source'>,
): boolean {
    return input.stored?.speakerLabels ?? readSpeakerLabelsMark(input.source);
}

/**
 * Подписи говорящих для повторного прогона. Догон с сохранёнными проходами
 * модель заново не размечает: подписи — только если сами проходы шли с
 * подписями (сохранённые как есть), иначе без подписей. Без сохранённых
 * проходов — режим вызывающего.
 */
export function rerunLabelsMode(
    input: Pick<CallAnalysisRerunInput, 'stored' | 'source' | 'speakerLabels'>,
): SpeakerLabelsMode {
    if (input.stored) {
        return storedPassesLabelled(input) ? 'stored' : 'none';
    }
    return input.speakerLabels ?? 'persist';
}

/**
 * Тип задания для повторного прогона: тип, заданный вручную
 * (`manualCallType`, переразбор по списку), иначе приор классификатора,
 * который видел штатный конвейер (`classifierCallType`), иначе итоговый
 * `callType`. Так ручная правка действует при каждом следующем переразборе,
 * догоне, test-retest и предпросмотре.
 */
export function callTypeOfAnalysis(source: unknown): string | null {
    if (typeof source !== 'object' || source === null) return null;
    const manual = manualCallTypeOf(source);
    if (manual !== null) return manual;
    const record = source as Record<string, unknown>;
    if (typeof record.classifierCallType === 'string') {
        return record.classifierCallType;
    }
    return typeof record.callType === 'string' ? record.callType : null;
}
