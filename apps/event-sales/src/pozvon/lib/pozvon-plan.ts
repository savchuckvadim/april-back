import { PozvonActionCode, PozvonPlanRowDto } from '../dto/pozvon.dto';
import {
    decidePozvonAction,
    extraBaseDeals,
    pickPozvonBaseDeal,
    pickRestartDeal,
    PozvonDeal,
} from './pozvon-decision';
import { PozvonOptions } from './pozvon-options';

/**
 * Разбор прозвона — ПЕРВЫЙ шаг прогона: кого отправляем, кого
 * перезапускаем, кого не трогаем. Чистые функции: чтение — в
 * `PozvonClientLoader`, запись — в писателях.
 *
 * Зачем отдельным шагом: владелец запускает прозвон сотнями и просил
 * «рационально работать с дублями — можно сначала проанализировать». По
 * разбору пишется журнал, и по нему видно, что пачка собралась не так, ДО
 * первой записи в Битрикс.
 */

/** Клиент прогона и его открытые основные сделки. */
export interface PozvonClient {
    /** `company:<id>` или `deal:<id>` у клиента без компании. */
    key: string;
    /** 0 — клиент без компании: работаем ровно по его сделке. */
    companyId: number;
    openBaseDeals: PozvonDeal[];
}

/** Решение по одному клиенту. */
export interface PozvonPlanItem {
    key: string;
    companyId: number;
    action: PozvonActionCode;
    /**
     * Отправка — основная, которую ведём в прозвон (null — заводим новую);
     * перезапуск — сделка из стадии прозвона или «Дозвона».
     */
    baseDeal: PozvonDeal | null;
    /** Лишние открытые основные — в «Дубль», и при отправке, и при перезапуске. */
    extraDeals: PozvonDeal[];
    note: string;
}

/** Итог разбора пачки. */
export interface PozvonPlan {
    items: PozvonPlanItem[];
    toSend: number;
    toRestart: number;
    skipped: number;
}

export interface PozvonPlanMode {
    /**
     * «Перезапустить всех»: клиента, который успел уйти из стадий прозвона
     * между сбором пачки и её частью, НЕ отправлять заново, а пропустить.
     * Пачка — это перезапуск тех, кто уже в прозвоне, а не новая отправка.
     */
    restartOnly?: boolean;
}

/** Разбор: действие и сделки по каждому клиенту. */
export const planPozvon = (
    clients: readonly PozvonClient[],
    options: PozvonOptions,
    mode: PozvonPlanMode = {},
): PozvonPlan => {
    const pozvonStageId = options.stage?.stageId ?? '';
    const restartStageId = options.restartStage?.stageId;
    const items = clients.map((client): PozvonPlanItem => {
        const decided = decidePozvonAction({
            openBaseDeals: client.openBaseDeals,
            pozvonStageId,
            skipStages: options.skipStages,
            restartStageId,
        });
        if (decided === 'send' && mode.restartOnly) {
            return item(client, 'skip', null, [], NOTE.leftPozvon);
        }
        if (decided === 'skip') {
            return item(client, 'skip', null, [], NOTE.skipStage);
        }
        if (decided === 'restart') {
            // Остаётся сделка, по которой уже звонит робот: на ней история
            // прозвона и счётчик. Остальные открытые основные — в «Дубль»:
            // механизм нарочно агрессивный, по клиенту должна остаться одна
            // основная, так прозвон чистит и старые дубли (решение 23.12).
            const deal = pickRestartDeal(
                client.openBaseDeals,
                pozvonStageId,
                restartStageId,
            );
            const extras = extraBaseDeals(
                client.openBaseDeals,
                deal?.dealId ?? null,
            );
            return item(
                client,
                'restart',
                deal,
                extras,
                `перезапуск робота автодозвона по сделке ${deal?.dealId ?? 0}${extraNote(extras)}`,
            );
        }
        const baseDeal = pickPozvonBaseDeal(client.openBaseDeals);
        const extraDeals = extraBaseDeals(
            client.openBaseDeals,
            baseDeal?.dealId ?? null,
        );
        const extra = extraNote(extraDeals);
        return item(
            client,
            'send',
            baseDeal,
            extraDeals,
            baseDeal
                ? `отправка в прозвон: сделка ${baseDeal.dealId}${extra}`
                : `отправка в прозвон: открытой основной нет, будет создана новая${extra}`,
        );
    });
    return {
        items,
        toSend: items.filter(entry => entry.action === 'send').length,
        toRestart: items.filter(entry => entry.action === 'restart').length,
        skipped: items.filter(entry => entry.action === 'skip').length,
    };
};

/** Строки разбора для ответа ручки и журнала — без объектов сделок. */
export const toPozvonRows = (
    items: readonly PozvonPlanItem[],
): PozvonPlanRowDto[] =>
    items.map(entry => ({
        companyId: entry.companyId,
        baseDealId: entry.baseDeal?.dealId ?? 0,
        action: entry.action,
        extraDealIds: entry.extraDeals.map(deal => deal.dealId),
        note: entry.note,
    }));

const extraNote = (extras: readonly PozvonDeal[]): string =>
    extras.length
        ? `; лишние основные в «Дубль»: ${extras.map(deal => deal.dealId).join(', ')}`
        : '';

const NOTE = {
    skipStage: 'пропущен: стадия клиента в исключениях прозвона',
    leftPozvon:
        'пропущен: клиент уже вне стадий прозвона — «перезапустить всех» его не отправляет',
} as const;

const item = (
    client: PozvonClient,
    action: PozvonActionCode,
    baseDeal: PozvonDeal | null,
    extraDeals: PozvonDeal[],
    note: string,
): PozvonPlanItem => ({
    key: client.key,
    companyId: client.companyId,
    action,
    baseDeal,
    extraDeals,
    note,
});
