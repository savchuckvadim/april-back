import { Injectable } from '@nestjs/common';
import { SALES_LIST_CODES } from '@lib/portal-lib/pbx/pbx-sales-list-reader/type/sales-list-record.type';
import { PBXService } from '@/modules/pbx';
import { reportEventColumnsOfList } from '../report';
import { buildIndicatorCatalog } from './portal-view-indicators.util';
import { PortalViewReader } from './portal-view.reader';
import type { PortalViewIndicator } from './portal-view.types';

/**
 * Каталог показателей портала: колонки событий из списка «KPI» (тот же
 * расчёт колонок, что у отчёта), бакеты звонков и колонки планов. Нужен
 * странице «Настройки отчёта» (что можно переименовать) и проверке ключей
 * своих названий при сохранении.
 *
 * Колонки «К исполнению» есть в каталоге, только когда показатель включён
 * на портале (настройка вида отчёта) — иначе переименовывать нечего.
 * Значение флага можно передать (сохранение, где он меняется этим же
 * запросом), иначе читается из настроек портала.
 *
 * Портал без списка KPI или без полей действия и типа — событий нет,
 * звонки и планы со звонковым фактом остаются. Ошибка чтения портала не
 * глушится: проверять ключи без каталога нельзя. Инстанс Битрикса не
 * нужен и не хранится — только модель портала на вызов.
 */
@Injectable()
export class PortalViewIndicatorsService {
    constructor(
        private readonly pbx: PBXService,
        private readonly view: PortalViewReader,
    ) {}

    async forDomain(
        domain: string,
        dueEnabled?: boolean,
    ): Promise<PortalViewIndicator[]> {
        const [{ PortalModel }, due] = await Promise.all([
            this.pbx.init(domain),
            dueEnabled === undefined
                ? this.view.read(domain).then(view => view.dueEnabled)
                : Promise.resolve(dueEnabled),
        ]);
        const kpiList = PortalModel.getListByCode(SALES_LIST_CODES.kpi);
        return buildIndicatorCatalog(
            reportEventColumnsOfList(kpiList?.bitrixfields, {
                dueEnabled: due,
            }),
        );
    }
}
