import { Injectable } from '@nestjs/common';
import {
    fetchPortalLiveFields,
    ImportModelFieldName,
    LivePortalFields,
    portalModelFieldName,
} from '@lib/data-import';
import { PBXService } from '@lib/pbx';

/** Поля компании и контакта: живые из Битрикса и наши из модели портала. */
export interface DataImportPortalFields {
    live: LivePortalFields;
    /** UF-имя нашего поля сущности по коду из модели портала; нет — null. */
    modelFieldName: ImportModelFieldName;
}

/**
 * Читает поля компании и контакта портала (crm.company.fields и
 * crm.contact.fields, по запросу на сущность) и модель портала. В Битрикс
 * только читает. fresh — модель портала мимо кэшей
 * (после установки поля и по кнопке «Обновить»): иначе до минуты виден
 * прежний слепок без нового поля. Поля Битрикса читаются всегда заново.
 * bitrix берётся из pbx.init внутри вызова и в this не хранится —
 * @Injectable безопасен.
 */
@Injectable()
export class DataImportPortalFieldsReader {
    constructor(private readonly pbx: PBXService) {}

    async read(domain: string, fresh = false): Promise<DataImportPortalFields> {
        if (fresh) this.pbx.forgetCachedPortal(domain);
        const { bitrix, PortalModel } = fresh
            ? await this.pbx.initFresh(domain)
            : await this.pbx.init(domain);
        return {
            live: await fetchPortalLiveFields(bitrix),
            modelFieldName: portalModelFieldName(PortalModel),
        };
    }
}
