import {
    ConflictException,
    HttpException,
    Injectable,
    InternalServerErrorException,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { Client } from 'generated/prisma';
import type { AuthUser } from '@lib/auth';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    PortalRegistrationService,
    RegisteredPortal,
    requirePortalDomain,
} from '@lib/portal-lib/store/registration';
import { CabinetPortalRepository } from '../../persistence/cabinet-portal.repository';
import { normalizeClientEmail } from '../client-email.util';
import {
    CabinetConnectionOwnerService,
    ConnectionOwnerInput,
} from './cabinet-connection-owner.service';
import { StartedConnectionOwner } from './connection-owner.view';

export interface StartConnectionInput {
    /** Домен портала в любом виде. */
    domain: string;
    /** Организация из списка; null — новая (или найденная по email). */
    clientId: number | null;
    clientName: string | null;
    /** Пусто — новой организации достаётся email владельца. */
    clientEmail: string | null;
    /** Владелец кабинета; null — его заведут позже. */
    owner: ConnectionOwnerInput | null;
}

export interface StartedConnection {
    portalId: number;
    domain: string;
    clientId: number;
    clientName: string;
    /** Организация создана этим вызовом. */
    createdClient: boolean;
    /** Портал заведён этим вызовом. */
    createdPortal: boolean;
    /** null — владельца не просили. */
    owner: StartedConnectionOwner | null;
}

type ClientRef = Pick<Client, 'id' | 'name'>;

/** Кого подключаем: организация из базы (если нашлась) и что ввёл человек. */
interface WantedClient {
    existing: ClientRef | null;
    name: string;
    /** Email для новой организации. */
    email: string | null;
    /** Ни ID, ни email организации не указали — узнаём её по названию. */
    byName: boolean;
}

const OWNER_FAILED =
    'Организация и портал сохранены, но завести владельца до конца не получилось. Отправьте форму ещё раз или продолжите с шага «Владелец кабинета»';

/**
 * «Начать подключение»: организация-клиент, портал и владелец кабинета
 * одним действием. Дублей не создаёт — портал ищется по домену в любом
 * написании, организация по email; повторный вызов с теми же данными
 * возвращает то же самое. Все отказы — до первой записи в базу.
 */
@Injectable()
export class CabinetConnectionStartService {
    private readonly logger = new Logger(CabinetConnectionStartService.name);

    constructor(
        private readonly portals: CabinetPortalRepository,
        private readonly registration: PortalRegistrationService,
        private readonly owners: CabinetConnectionOwnerService,
    ) {}

    /**
     * @param user администратор April: от его имени назначается владелец
     * @throws UserInputException — не домен, не указана организация, владелец
     *   не подходит
     * @throws NotFoundException — выбранной организации нет
     * @throws ConflictException — портал, email или владелец уже заняты
     */
    async start(
        input: StartConnectionInput,
        user: AuthUser,
    ): Promise<StartedConnection> {
        const domain = requirePortalDomain(input.domain);
        const portal = await this.registration.findByDomain(domain);
        const wanted = await this.wantedClient(input);
        const known = knownClientOf(domain, portal, wanted);
        if (input.owner) {
            await this.owners.check(input.owner, {
                portalId: portal?.id ?? null,
                clientId: known?.id ?? null,
            });
        }

        const client = known ?? (await this.createClient(wanted));
        const portalId = await this.portalOf(client, domain, portal);
        return {
            portalId: Number(portalId),
            domain,
            clientId: Number(client.id),
            clientName: client.name,
            createdClient: known === null,
            createdPortal: portal === null,
            owner: input.owner
                ? await this.assignOwner(user, portalId, input.owner)
                : null,
        };
    }

    private async wantedClient(
        input: StartConnectionInput,
    ): Promise<WantedClient> {
        const name = input.clientName?.trim() ?? '';
        if (input.clientId !== null) {
            const existing = await this.portals.findClient(
                BigInt(input.clientId),
            );
            if (!existing) {
                throw new NotFoundException('Организация-клиент не найдена');
            }
            return { existing, name, email: null, byName: false };
        }
        if (!name) {
            throw new UserInputException(
                'Укажите название организации или выберите её из списка',
            );
        }
        const entered = normalizeClientEmail(input.clientEmail);
        const email = entered ?? normalizeClientEmail(input.owner?.email);
        const existing = email
            ? await this.portals.findClientByEmail(email)
            : null;
        return { existing, name, email, byName: entered === null };
    }

    private async createClient(wanted: WantedClient): Promise<ClientRef> {
        const client = await this.portals.createClient({
            name: wanted.name,
            email: wanted.email,
        });
        this.logger.log(
            `Заведена организация «${client.name}» (id ${client.id})`,
        );
        return client;
    }

    /** Портал этой организации: нового — заводим, ничей — привязываем. */
    private async portalOf(
        client: ClientRef,
        domain: string,
        portal: RegisteredPortal | null,
    ): Promise<bigint> {
        if (!portal) {
            const created = await this.registration.create({
                domain,
                clientId: client.id,
            });
            return created.id;
        }
        if (!portal.clients) {
            await this.portals.attachClient(portal.id, client.id);
            this.logger.log(
                `Портал ${domain} привязан к организации «${client.name}» (id ${client.id})`,
            );
        }
        return portal.id;
    }

    /**
     * Владелец — последним. Сорвался — организация и портал остаются:
     * повторный вызов найдёт их и доведёт дело до конца.
     */
    private async assignOwner(
        user: AuthUser,
        portalId: bigint,
        owner: ConnectionOwnerInput,
    ): Promise<StartedConnectionOwner> {
        try {
            return await this.owners.assign(user, portalId, owner);
        } catch (error) {
            if (error instanceof HttpException && error.getStatus() < 500) {
                throw error;
            }
            this.logger.error(
                `Портал ${portalId}: владелец не заведён`,
                error instanceof Error ? error.stack : String(error),
            );
            throw new InternalServerErrorException(OWNER_FAILED);
        }
    }
}

/**
 * Организация, за которой будет портал, если она уже есть: та, к которой он
 * привязан, выбранная в списке или найденная; null — её нужно создать.
 *
 * @throws ConflictException — портал у другой организации либо email
 *   владельца уже у организации с другим названием
 */
function knownClientOf(
    domain: string,
    portal: RegisteredPortal | null,
    { existing, name, byName }: WantedClient,
): ClientRef | null {
    const attached = portal?.clients;
    if (attached) {
        if (
            existing?.id === attached.id ||
            (byName && isSameName(attached.name, name))
        ) {
            return attached;
        }
        throw new ConflictException(
            `Портал ${domain} уже привязан к организации «${attached.name}» — выберите её или проверьте домен`,
        );
    }
    if (existing && byName && !isSameName(existing.name, name)) {
        throw new ConflictException(
            `Email владельца уже у организации «${existing.name}» — выберите её из списка или укажите другой email организации`,
        );
    }
    return existing;
}

const isSameName = (left: string, right: string): boolean =>
    left.trim().toLowerCase() === right.trim().toLowerCase();
