import {
    COMPLECT_VARIANT_FINAL_STAGES,
    COMPLECT_VARIANT_STAGE,
    type ComplectVariantStageCode,
} from '@lib/portal-lib/pbx/pbx-complect-variant-smart';
import {
    DEFAULT_COMPLECT_COMPOSITION,
    parseComplectComposition,
    type ComplectComposition,
} from '../type/complect-composition.type';
import {
    asSnapshotRecord,
    readSnapshotDocuments,
    type SnapshotRecord,
} from './snapshot-documents.util';

/** Набор варианта комплекта на следующий период. */
export interface PeriodVariantBuild {
    /** Слепок конструктора с этим набором: колонка `rows` у копии варианта. */
    rows: string;
    /** Товарные строки набора в формате `crm.item.productrow.set`. */
    productRows: SnapshotRecord[];
}

/**
 * Варианты комплекта в следующем периоде отдела сервиса. Запись варианта в базе
 * одна, в ней набор действующего комплекта; наборы и настройки сборки следующего
 * периода конструктор держит в слепке самого периода, `documents.periodVariants`.
 */
export interface PeriodVariants {
    /** Режим, настройки КП и вариант, открытый в следующем периоде. */
    composition: ComplectComposition;
    /** Наборы по id элемента смарта «Варианты комплекта». */
    builds: ReadonlyMap<number, PeriodVariantBuild>;
    /** Варианты, закрытые в следующем периоде («Отклонён»). */
    closedIds: ReadonlySet<number>;
    /**
     * Варианты, про которые период записал, что они в работе. Записи нет — нет и
     * решения: стадии у конструктора могли не загрузиться.
     */
    activeIds: ReadonlySet<number>;
    /**
     * В `builds` все варианты периода: кого в списке нет, того завели в текущем
     * периоде позже. false — конструктор писал слепок без списка вариантов.
     */
    isComplete: boolean;
}

const toId = (value: unknown): number | null => {
    const id = Number(value);
    return Number.isInteger(id) && id > 0 ? id : null;
};

const readBuild = (raw: unknown): [number, PeriodVariantBuild][] => {
    const { variantSmartId, snapshot, productRows } = asSnapshotRecord(raw);
    const id = toId(variantSmartId);
    const content = asSnapshotRecord(snapshot);
    if (id === null || !Object.keys(content).length) return [];
    return [
        [
            id,
            {
                rows: JSON.stringify(content),
                productRows: Array.isArray(productRows)
                    ? productRows.map(asSnapshotRecord)
                    : [],
            },
        ],
    ];
};

/** Что период решил о варианте. */
interface StageDecision {
    id: number;
    isClosed: boolean;
}

const STAGE_CODES: readonly unknown[] = Object.values(COMPLECT_VARIANT_STAGE);

/** Код стадии незнакомый — решения нет. */
const readStage = (raw: unknown): StageDecision[] => {
    const { variantSmartId, stage } = asSnapshotRecord(raw);
    const id = toId(variantSmartId);
    if (id === null || !STAGE_CODES.includes(stage)) return [];
    const isClosed = COMPLECT_VARIANT_FINAL_STAGES.includes(
        stage as ComplectVariantStageCode,
    );
    return [{ id, isClosed }];
};

const decidedIds = (
    decisions: readonly StageDecision[],
    isClosed: boolean,
): ReadonlySet<number> =>
    new Set(
        decisions
            .filter(decision => decision.isClosed === isClosed)
            .map(({ id }) => id),
    );

/**
 * Варианты следующего периода из его слепка; null — слепок собирал прежний
 * конструктор, у него набор варианта один на оба периода.
 */
export const readSnapshotPeriodVariants = (
    rows: string | null | undefined,
): PeriodVariants | null => {
    const { periodVariants } = readSnapshotDocuments(rows);
    if (!periodVariants) return null;
    const { composition, builds, stages, isComplete } =
        asSnapshotRecord(periodVariants);
    const decisions = (Array.isArray(stages) ? stages : []).flatMap(readStage);
    return {
        composition:
            parseComplectComposition(JSON.stringify(composition)) ??
            DEFAULT_COMPLECT_COMPOSITION,
        builds: new Map(
            (Array.isArray(builds) ? builds : []).flatMap(readBuild),
        ),
        closedIds: decidedIds(decisions, true),
        activeIds: decidedIds(decisions, false),
        isComplete: isComplete === true,
    };
};
