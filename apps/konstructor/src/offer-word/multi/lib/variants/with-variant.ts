import { DocumentVariantDto } from '@app/konstructor/document-generate/dto/document-variant/document-variant.dto';
import { DocumentVariantsRequest } from './resolve-document-variants';

/** Запрос одиночного документа: тот же запрос без участников и настроек их сборки. */
export type SingleDocumentRequest<T extends DocumentVariantsRequest> = Omit<
    T,
    'composition' | 'variants'
>;

/**
 * Payload одиночного рендера с данными одного участника. Всё «про сделку»
 * (шаблон, получатель, менеджер, счета) остаётся от запроса, всё «про
 * комплект» — от участника. Сам запрос не мутируется.
 *
 * Возвращается запрос без `variants` и `composition` (для Word — старый DTO):
 * core-сервисы печатают одного участника и про мультивариантность не знают —
 * участники и настройки сборки дальше не идут. Подходит любому запросу с
 * участниками: Word-КП и PDF-КП.
 */
export const withVariant = <T extends DocumentVariantsRequest>(
    dto: T,
    variant: DocumentVariantDto,
): SingleDocumentRequest<T> => {
    const base: SingleDocumentRequest<T> & Partial<DocumentVariantsRequest> = {
        ...dto,
    };
    delete base.composition;
    delete base.variants;
    // комплекты, вид их печати, наполнение наборов для сравнения и таблица
    // сравнения — «про комплект»: берутся только от участника, иначе наполнение
    // одного участника попало бы в документ другого
    delete base.complects;
    delete base.complectsMode;
    delete base.alternativeComplects;
    delete base.complectsComparison;

    return {
        ...base,
        contractType: variant.contractType,
        complect: variant.complect,
        ...(variant.complects ? { complects: variant.complects } : {}),
        ...(variant.complectsMode
            ? { complectsMode: variant.complectsMode }
            : {}),
        ...(variant.alternativeComplects
            ? { alternativeComplects: variant.alternativeComplects }
            : {}),
        ...(variant.complectsComparison
            ? { complectsComparison: variant.complectsComparison }
            : {}),
        contract: variant.contract,
        supply: variant.supply,
        rows: variant.rows,
        sets: variant.sets,
        total: variant.total,
    };
};

/**
 * Группы участников по типу договора — по группе на договор и на счёт.
 * Порядок групп — порядок первого появления типа.
 */
export const groupVariantsByContractType = (
    variants: readonly DocumentVariantDto[],
): DocumentVariantDto[][] => {
    const groups = new Map<string, DocumentVariantDto[]>();
    for (const variant of variants) {
        const key = String(variant.contractType);
        const group = groups.get(key);
        if (group) {
            group.push(variant);
        } else {
            groups.set(key, [variant]);
        }
    }
    return [...groups.values()];
};
