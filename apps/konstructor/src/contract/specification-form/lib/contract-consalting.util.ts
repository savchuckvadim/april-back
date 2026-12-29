import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import type { SpecificationConsalting } from './contract-form.util';

export const HOTLINE_CODE = 'hotline';
export const HOTLINE_NAME = 'Горячая Линия';

/** Старшинство консалтинга: «Премиум» полностью включает «Советы экспертов» */
const CONSALTING_RANK: Record<string, number> = { sovex: 1, pkpremium: 2 };
const consaltingRank = (code: string | undefined): number =>
    CONSALTING_RANK[code ?? ''] ?? 0;

/**
 * ПК/ГЛ из группы «Правовая поддержка»: название консалтинга (входящего в
 * комплект или платного), иначе горячая линия, если она в комплекте.
 * Консалтинг в наборе один; пришли оба — в договор идёт старший, порядок в
 * запросе роли не играет. Текстов договора у консалтинга в новой модели нет
 * (легаси брал их из таблицы products).
 *
 * Чистая функция: форма договора берёт по ней ПК/ГЛ всего комплекта, а
 * блок спецификации Гаранта — ПК/ГЛ его собственного раздела наполнения.
 */
export const consaltingFromComplect = (
    complect: readonly ComplectDto[],
    rows: readonly ProductRowDto[],
): SpecificationConsalting => {
    const group = complect.find(
        item => item.type === INFOBLOCK_GROUP_TYPE.CONSULTING,
    );
    const senior = (group?.value ?? [])
        .filter(block => block.code !== HOTLINE_CODE && block.checked !== false)
        .sort((a, b) => consaltingRank(b.code) - consaltingRank(a.code))[0];
    const hotline =
        group?.value.some(block => block.code === HOTLINE_CODE) ||
        rows.some(row => row.product?.withConsalting);
    return {
        name: senior?.title || senior?.name || (hotline ? HOTLINE_NAME : ''),
        prop: '',
        comment: '',
    };
};
