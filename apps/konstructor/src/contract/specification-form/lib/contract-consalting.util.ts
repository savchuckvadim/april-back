import { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';
import type { SpecificationConsalting } from './contract-form.util';

export const HOTLINE_CODE = 'hotline';
export const HOTLINE_NAME = 'Горячая Линия';

/**
 * ПК/ГЛ из группы «Правовая поддержка»: платный консалтинг — его
 * название, иначе горячая линия, если она в комплекте. Текстов договора
 * у консалтинга в новой модели нет (легаси брал их из таблицы products).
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
    const paid = group?.value.find(
        block => block.code !== HOTLINE_CODE && block.checked !== false,
    );
    const hotline =
        group?.value.some(block => block.code === HOTLINE_CODE) ||
        rows.some(row => row.product?.withConsalting);
    return {
        name: paid?.title || paid?.name || (hotline ? HOTLINE_NAME : ''),
        prop: '',
        comment: '',
    };
};
