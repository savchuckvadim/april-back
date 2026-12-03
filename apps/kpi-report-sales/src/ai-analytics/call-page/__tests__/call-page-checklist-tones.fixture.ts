import { readCallPageAnalysis } from '../call-page-analysis.reader';
import { buildCallPageFacts } from '../call-page-facts.presenter';
import { CALL_PAGE_FACT_LABELS } from '../call-page.const';
import type { CallPageFactDto } from '../dto/call-page-fact.dto';

/** Разбор «Хвоста» с прода (03.12.2026): всё было красным. */
export const HVOST_PROD = [
    '1. ЖЕЛАНИЕ РАБОТАТЬ С ГАРАНТОМ — ✗ не задан вопрос о впечатлениях.',
    '2. ЧТО ПРЕДЛОЖИЛИ — ✓ озвучен переход на расширенный доступ.',
    '3. РЕАКЦИЯ НА ЦЕНУ — ✗ цена не озвучена и реакция не получена.',
    '4. ПРОЦЕСС ПРИНЯТИЯ РЕШЕНИЯ — ✗ не проработан детально.',
    '5. ВЫХОД НА РЕШЕНИЕ — ✗ не состоялся из-за обрыва связи.',
    'ИТОГ: Хвост не пройден, инициатива потеряна.',
].join('\n');

/** Разбор 5К с прода: без отметок. */
export const FIVE_K_PROD = [
    'КЛИЕНТ — выявлены задачи: поиск тех. документации; КЛИЕНТА интересуют ГОСТы.',
    'КОМПАНИЯ — ООО «Форма Лайф»; механизм принятия решения не ясен;',
    'КОЛЛЕГИ — не выяснено;',
    'КОНКУРЕНТ — не упоминался;',
    'КРИТЕРИИ ВЫБОРА — не выяснено.',
].join('\n');

/** Строки итогов презентации по нагрузке разбора. */
export function checklistFactsOf(
    payload: Record<string, unknown>,
): CallPageFactDto[] {
    const view = readCallPageAnalysis({
        callType: 'presentation',
        outcome: 'advanced',
        ...payload,
    });
    if (view === null) throw new Error('разбор не прочитан');
    return buildCallPageFacts(view);
}

function checklistFactOf(
    label: string,
    payload: Record<string, unknown>,
): CallPageFactDto {
    const found = checklistFactsOf(payload).find(fact => fact.label === label);
    if (found === undefined) throw new Error(`нет строки «${label}»`);
    return found;
}

/** «Чек-лист ХВОСТ»; итог по умолчанию — не выполнен. */
export const hvostFact = (payload: Record<string, unknown>): CallPageFactDto =>
    checklistFactOf(CALL_PAGE_FACT_LABELS.hvost, {
        hvostDone: false,
        ...payload,
    });

/** «Чек-лист 5К»; итог по умолчанию — не выполнен. */
export const fiveKFact = (payload: Record<string, unknown>): CallPageFactDto =>
    checklistFactOf(CALL_PAGE_FACT_LABELS.fiveK, {
        fiveKDone: false,
        ...payload,
    });

export const tonesOf = (fact: CallPageFactDto): string[] =>
    fact.lines.map(line => line.tone);
