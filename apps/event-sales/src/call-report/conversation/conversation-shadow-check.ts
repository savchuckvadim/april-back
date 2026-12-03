import type { TranscriptionPipelineView } from '@lib/call-lib';
import {
    findConversationChain,
    newCheckRun,
    noteOverlong,
    noteSpend,
    type ConversationAssemblyDeps,
} from './conversation-assembly.util';
import type { ConversationChain } from './conversation-chain.util';
import type { ConversationCheckRun } from './conversation-check-run';
import { isUsableRow } from './conversation-rows.util';
import type { ConversationSettings } from './conversation-settings.util';

/**
 * Теневая проверка перезвона из другой карточки (режим `shadow`). Запускается
 * без ожидания (ConversationShadowTasks) ПОСЛЕ того, как применяемый
 * результат сборки уже определён, и на него не влияет: отдельный запрос
 * соседей по всем сущностям менеджера, пары якоря с
 * соседями других карточек — модели, ответ только в журнал. Любой сбой
 * (чтение соседа, хранилище) — одна строка warn, наружу ничего не бросается;
 * расход — строкой журнала, в разбор не входит.
 */
export async function runShadowCheck(
    deps: ConversationAssemblyDeps,
    domain: string,
    anchor: TranscriptionPipelineView,
    settings: ConversationSettings,
): Promise<void> {
    const anchorId = Number(anchor.id);
    let run: ConversationCheckRun | null = null;
    try {
        const found = await findConversationChain(
            deps,
            domain,
            anchor,
            settings,
            'manager',
        );
        if (found === null) return;
        noteOverlong(deps.logger, domain, anchorId, found.chain, true);
        run = newCheckRun(deps, domain, found.stored);
        await shadowPairs(deps, run, found.chain, anchor);
    } catch (error) {
        deps.logger.warn(
            `Разговор из нескольких записей (${domain}), запись ${anchorId}: теневая проверка не удалась, на разбор это не влияет: ${(error as Error).message}`,
        );
    } finally {
        if (run !== null) {
            noteSpend(deps.logger, domain, anchorId, run, 'shadow');
        }
    }
}

/**
 * Пары якоря с соседями по сцепке из других карточек — теневой проверкой.
 * Строки соседей читаются лишь тогда, когда пара стала кандидатом.
 */
async function shadowPairs(
    deps: Pick<ConversationAssemblyDeps, 'reader'>,
    run: ConversationCheckRun,
    chain: ConversationChain,
    anchor: TranscriptionPipelineView,
): Promise<void> {
    const index = chain.records.findIndex(
        item => item.transcriptionId === Number(anchor.id),
    );
    if (index === -1 || !isUsableRow(anchor)) return;
    const entity = chain.records[index].entity;
    for (const neighbour of [index - 1, index + 1]) {
        const other = chain.records[neighbour];
        if (other === undefined || other.entity === entity) continue;
        const row = await deps.reader.read(other.transcriptionId);
        if (!isUsableRow(row)) continue;
        await (neighbour < index
            ? run.shadowCheck(row, anchor)
            : run.shadowCheck(anchor, row));
    }
}
