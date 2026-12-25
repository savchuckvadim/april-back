import { Injectable, Logger, NotFoundException } from '@nestjs/common';
import type { PortalEmployee } from '@lib/bx-department/lib/portal-employees.util';
import { PortalEmployeesService } from '@lib/bx-department/services/portal-employees.service';
import type { CabinetPortalRef } from '../../domain/cabinet-context';
import { PasswordHasher } from '../../infrastructure/password-hasher';
import { CabinetMembershipRepository } from '../../persistence/cabinet-membership.repository';
import { CabinetTelegramBindingRepository } from '../../persistence/cabinet-telegram-binding.repository';
import { CabinetPeopleListsService } from './cabinet-people-lists.service';
import {
    PEOPLE_LISTS,
    PeopleListCode,
    PeopleListKind,
} from './people-lists.registry';
import { buildPeople, PersonView } from './people.view';

/** Список людей для экрана: название и пояснение, без кода настройки. */
export interface PeopleListView {
    code: PeopleListCode;
    kind: PeopleListKind;
    title: string;
    description: string;
}

export interface PeopleTable {
    people: PersonView[];
    lists: PeopleListView[];
    /** Битрикс не ответил — почему, по-русски; null — всё в порядке. */
    employeesError: string | null;
}

const NO_DOMAIN =
    'У портала не задан домен — сотрудников Битрикс24 взять неоткуда. Показаны учётки и люди из списков.';
const NO_ANSWER =
    'Битрикс24 не отдал список сотрудников — проверьте подключение портала и обновите страницу. Показаны учётки и люди из списков.';

/**
 * Таблица «кто есть кто» на портале: сотрудники Битрикса, учётки кабинета,
 * привязки Telegram и списки. Битрикс не ответил — таблица всё равно
 * отдаётся, с пояснением: учётки и списки нужны и без него.
 */
@Injectable()
export class CabinetPeopleReadService {
    private readonly logger = new Logger(CabinetPeopleReadService.name);

    constructor(
        private readonly memberships: CabinetMembershipRepository,
        private readonly bindings: CabinetTelegramBindingRepository,
        private readonly employees: PortalEmployeesService,
        private readonly lists: CabinetPeopleListsService,
        private readonly hasher: PasswordHasher,
    ) {}

    /** @param refresh перечитать сотрудников из Битрикса мимо кэша */
    async read(
        portal: CabinetPortalRef,
        refresh = false,
    ): Promise<PeopleTable> {
        const [staff, members, bindings, lists] = await Promise.all([
            this.staffOf(portal, refresh),
            this.memberships.listByPortal(portal.id),
            this.bindings.listActiveByPortal(portal.id),
            this.lists.read(Number(portal.id)),
        ]);
        return {
            people: buildPeople({
                employees: staff.employees,
                members,
                bindings,
                lists,
                hasPassword: user => this.hasher.isUsable(user.password),
            }),
            lists: PEOPLE_LISTS.map(({ code, kind, title, description }) => ({
                code,
                kind,
                title,
                description,
            })),
            employeesError: staff.error,
        };
    }

    private async staffOf(
        portal: CabinetPortalRef,
        refresh: boolean,
    ): Promise<{ employees: PortalEmployee[]; error: string | null }> {
        if (!portal.domain) return { employees: [], error: NO_DOMAIN };
        try {
            return {
                employees: await this.employees.listByPortalId(
                    Number(portal.id),
                    refresh,
                ),
                error: null,
            };
        } catch (error) {
            this.logger.warn(
                `Portal ${portal.domain}: сотрудники Битрикса не получены: ${
                    error instanceof Error ? error.message : String(error)
                }`,
            );
            return { employees: [], error: NO_ANSWER };
        }
    }
}

/** Строка учётки в таблице: у каждой учётки портала она есть. */
export function personOfMembership(
    people: readonly PersonView[],
    membershipId: string,
): PersonView {
    const person = people.find(item => item.member?.id === membershipId);
    if (!person) {
        throw new NotFoundException(
            'Учётка пропала с портала — обновите страницу',
        );
    }
    return person;
}
