import {
    COMPLECT_VARIANT_FINAL_STAGES,
    COMPLECT_VARIANT_STAGE,
    resolveComplectVariantStageCode,
} from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import type { PeriodVariants } from '../../../modules/inner-deal/lib/snapshot-period-variants.util';

/** Вариант в том виде, в каком он нужен отбору: только стадия элемента. */
export interface VariantStageCandidate {
    stageId?: string | null;
}

/**
 * Итог по варианту уже подведён: «Успех» (уехал в поставку в прошлый раз),
 * «Отклонён» (менеджер сказал «нет») или «Не состоялся» (не выбрали).
 *
 * Такие варианты не едут никуда и не переоцениваются: иначе наборы прошлых
 * периодов копились бы в каждой новой сервисной сделке, а робот затирал бы
 * ручное решение менеджера.
 */
export const isFinalVariantStage = (stageId?: string | null): boolean => {
    const code = resolveComplectVariantStageCode(stageId);
    return code !== null && COMPLECT_VARIANT_FINAL_STAGES.includes(code);
};

/**
 * Какие варианты комплекта переезжают вместе со сделкой: все, по которым ещё
 * не подведён итог.
 *
 * Раньше здесь было ещё правило «есть помеченные „Текущий“ — едут только
 * они». Его пришлось убрать: конструктор теперь ставит «Текущий»
 * АВТОМАТИЧЕСКИ тому варианту, который менеджер открыл на экране. С прежним
 * правилом робот увозил бы в сервисную сделку один открытый набор, а
 * менеджер, отправляя поставку, видел бы в заявке все свои варианты.
 *
 * Накопление наборов прошлых периодов лечит не это правило, а финальные
 * стадии: уехавшие помечаются «Успех», не уехавшие — «Не состоялся»
 * (ComplectVariantLifecycleService), и в следующий раз они уже не поедут.
 *
 * Зеркало правила на фронте — `selectParticipants` в
 * `front/konstructor/src/modules/modules/complect-variant/lib/complect-variant-participants.ts`.
 */
export const selectVariantsToCopy = <T extends VariantStageCandidate>(
    candidates: readonly T[],
): T[] =>
    candidates.filter(candidate => !isFinalVariantStage(candidate.stageId));

const isRequested = (stageId?: string | null): boolean =>
    resolveComplectVariantStageCode(stageId) === COMPLECT_VARIANT_STAGE.SUPPLY;

/**
 * Перезаключение: кого из незакрытых вариантов берёт следующий период.
 *
 * Остаются закрытые в нём («Отклонён») и те, кого в его полном списке нет: их
 * завели в текущем периоде позже. Названный заявкой (init-supply ставит ему
 * «Поставка») едет и без набора в списке: список отстаёт, когда период сохраняли
 * в двух окнах, и вариант потерялся бы. Своего решения у периода нет (`period` —
 * null) — едут все.
 */
export const selectPeriodVariants = <
    T extends VariantStageCandidate & { sourceItemId: number },
>(
    candidates: readonly T[],
    period: Pick<PeriodVariants, 'builds' | 'closedIds' | 'isComplete'> | null,
): T[] =>
    candidates.filter(
        ({ sourceItemId, stageId }) =>
            !period ||
            (!period.closedIds.has(sourceItemId) &&
                (!period.isComplete ||
                    period.builds.has(sourceItemId) ||
                    isRequested(stageId))),
    );
