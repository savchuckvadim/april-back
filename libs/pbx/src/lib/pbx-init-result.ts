import type { BitrixService } from '@/modules/bitrix/bitrix.service';
import type { IPortal } from '@lib/portal-lib/portal/interfaces/portal.interface';
import type { PortalModel } from '@lib/portal-lib/portal/services/portal.model';
import { copyPlainData } from '@lib/shared';
import { PBX_INIT_STEP, timeInitStepSync } from './pbx-init-metrics';

/** Что получает вызвавший `PBXService.init`. */
export interface PbxInitResult {
    /** Клиент Битрикса: свой у каждого init, batch-команды копятся в нём. */
    readonly bitrix: BitrixService;
    /** Карта портала: своя копия, снимается при первом чтении. */
    readonly portal: IPortal;
    /** Модель поверх той же копии, что в `portal`. */
    readonly PortalModel: PortalModel;
    /** Сборка портала из нашей БД: тоже своя копия при первом чтении. */
    readonly internalPortal: IPortal | undefined;
}

/** Из чего собирается результат: карты здесь общие для всех вызовов. */
export interface PbxInitSource {
    bitrix: BitrixService;
    portal: IPortal;
    internalPortal: IPortal | undefined;
    createModel: (portal: IPortal) => PortalModel;
}

/** Создать при первом обращении, дальше отдавать то же самое. */
const once = <T>(create: () => T): (() => T) => {
    let made: { value: T } | undefined;
    return () => (made ??= { value: create() }).value;
};

const ownCopy = <T>(shared: T): T =>
    timeInitStepSync(PBX_INIT_STEP.portalCopy, () => copyPlainData(shared));

/**
 * Результат init, в котором карта портала копируется по требованию.
 *
 * Потребители достраивают и правят карту под себя, поэтому общий объект им
 * отдавать нельзя: правка протекла бы в соседние запросы. Но шести вызовам из
 * десяти нужен только клиент Битрикса, а карта весит около мегабайта. Раньше
 * её копировали дважды на каждый init, теперь копию оплачивает тот, кто читает.
 */
export const pbxInitResult = (source: PbxInitSource): PbxInitResult => {
    const portal = once(() => ownCopy(source.portal));
    const model = once(() => source.createModel(portal()));
    const internalPortal = once(() => ownCopy(source.internalPortal));

    return {
        bitrix: source.bitrix,
        get portal() {
            return portal();
        },
        get PortalModel() {
            return model();
        },
        get internalPortal() {
            return internalPortal();
        },
    };
};
