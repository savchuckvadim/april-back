import { findPbxSalesEventField } from '@lib/portal-lib/pbx-domain/field/type/sales/event/pbx-sales-event-field.type';
import { PbxConcurentBrandCode } from '@lib/portal-lib/pbx-domain/field/type/sales/event/concurents/pbx-concurents-dictionary.const';

/** Название бренда для людей — из items поля «Конкуренты». */
export function competitorBrandTitle(brand: PbxConcurentBrandCode): string {
    const items: readonly { code: string; name: string }[] =
        findPbxSalesEventField('concurents_multiple')?.items ?? [];
    return items.find(item => item.code === brand)?.name ?? brand;
}
