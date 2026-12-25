import { Injectable } from '@nestjs/common';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    EnumPortalAppCode,
    PortalAppSettingsPatch,
    PortalAppSettingsService,
} from '@lib/portal-lib/store/app-settings';
import {
    findPeopleList,
    PEOPLE_LISTS,
    PeopleListCode,
    PeopleListDefinition,
} from './people-lists.registry';
import {
    listIdsOf,
    listsOfPerson,
    PeopleListMembers,
    toListSetting,
    withListId,
} from './people-list-ids.util';

/** Что изменить: код списка → включить (true) или убрать (false). */
export type PeopleListChanges = Readonly<Record<string, boolean>>;

/**
 * Списки людей портала (отделы и рассылки) — чтение и правка по одному
 * человеку. Значения берутся как сохранены на портале, мимо кэша; пишет их
 * тот же сервис, что страница «Настройки приложений», — он и сбрасывает
 * кэш приложений.
 */
@Injectable()
export class CabinetPeopleListsService {
    constructor(private readonly settings: PortalAppSettingsService) {}

    /** Кто в каком списке сейчас. */
    async read(portalId: number): Promise<PeopleListMembers> {
        const records = await this.settings.listByPortal(portalId);
        const byApp = new Map(
            records.map(record => [record.appCode, record.settings]),
        );
        return new Map(
            PEOPLE_LISTS.map(list => [
                list.code,
                listIdsOf(byApp.get(list.app)?.[list.settingCode]),
            ]),
        );
    }

    /**
     * Добавить или убрать человека в присланных списках; остальные списки
     * и остальные люди не меняются. Возвращает свежие списки человека.
     */
    async update(
        portalId: number,
        bitrixUserId: string,
        changes: PeopleListChanges,
    ): Promise<PeopleListCode[]> {
        const requested = requestedLists(changes);
        const current = await this.read(portalId);
        const patches = new Map<EnumPortalAppCode, Record<string, string>>();
        for (const [list, included] of requested) {
            const ids = withListId(
                current.get(list.code) ?? [],
                bitrixUserId,
                included,
            );
            if (!ids) continue;
            const patch = patches.get(list.app) ?? {};
            patch[list.settingCode] = toListSetting(ids);
            patches.set(list.app, patch);
        }
        for (const [app, patch] of patches) {
            await this.settings.save(
                portalId,
                app,
                patch as PortalAppSettingsPatch<typeof app>,
            );
        }
        return listsOfPerson(await this.read(portalId), bitrixUserId);
    }
}

/** Проверка запроса целиком до первой записи. */
function requestedLists(
    changes: PeopleListChanges,
): Array<[PeopleListDefinition, boolean]> {
    const requested = Object.entries(changes).map(
        ([code, included]): [PeopleListDefinition, boolean] => {
            const list = findPeopleList(code);
            if (!list) {
                throw new UserInputException(
                    `Списка «${code}» нет — обновите страницу`,
                );
            }
            if (typeof included !== 'boolean') {
                throw new UserInputException(
                    `Список «${list.title}»: нужно «да» или «нет»`,
                );
            }
            return [list, included];
        },
    );
    if (requested.length === 0) {
        throw new UserInputException('Не выбран ни один список');
    }
    return requested;
}
