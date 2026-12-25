import {
    ConflictException,
    Injectable,
    Logger,
    NotFoundException,
} from '@nestjs/common';
import { Client } from 'generated/prisma';
import { UserInputException } from '@lib/core/filters/user-input.exception';
import {
    PortalRegistrationService,
    requirePortalDomain,
} from '@lib/portal-lib/store/registration';
import { CabinetPortalRepository } from '../../persistence/cabinet-portal.repository';
import { normalizeClientEmail } from '../client-email.util';

export interface StartConnectionInput {
    /** Домен портала в любом виде. */
    domain: string;
    /** Организация из списка; null — новая (или найденная по email). */
    clientId: number | null;
    clientName: string | null;
    clientEmail: string | null;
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
}

type ClientRef = Pick<Client, 'id' | 'name'>;

/** Кого подключаем: организация из базы (если нашлась) и что ввёл человек. */
interface WantedClient {
    existing: ClientRef | null;
    name: string;
    email: string | null;
}

/**
 * «Начать подключение»: организация-клиент и портал одним действием.
 * Дублей не создаёт — портал ищется по домену в любом написании,
 * организация по email; повторный вызов с теми же данными возвращает то же
 * самое. Все отказы — до первой записи в базу.
 */
@Injectable()
export class CabinetConnectionStartService {
    private readonly logger = new Logger(CabinetConnectionStartService.name);

    constructor(
        private readonly portals: CabinetPortalRepository,
        private readonly registration: PortalRegistrationService,
    ) {}

    /**
     * @throws UserInputException — не домен или не указана организация
     * @throws NotFoundException — выбранной организации нет
     * @throws ConflictException — портал уже у другой организации
     */
    async start(input: StartConnectionInput): Promise<StartedConnection> {
        const domain = requirePortalDomain(input.domain);
        const portal = await this.registration.findByDomain(domain);
        const wanted = await this.wantedClient(input);

        if (portal?.clients) {
            const owner = portal.clients;
            if (!isSameClient(owner, wanted)) {
                throw new ConflictException(
                    `Портал ${domain} уже привязан к организации «${owner.name}» — выберите её или проверьте домен`,
                );
            }
            return startedOf(portal.id, domain, owner, false, false);
        }

        const client = wanted.existing ?? (await this.createClient(wanted));
        const createdClient = wanted.existing === null;
        if (portal) {
            await this.portals.attachClient(portal.id, client.id);
            this.logger.log(
                `Портал ${domain} привязан к организации «${client.name}» (id ${client.id})`,
            );
            return startedOf(portal.id, domain, client, createdClient, false);
        }
        const created = await this.registration.create({
            domain,
            clientId: client.id,
        });
        return startedOf(created.id, domain, client, createdClient, true);
    }

    private async wantedClient(
        input: StartConnectionInput,
    ): Promise<WantedClient> {
        const name = input.clientName?.trim() ?? '';
        const email = normalizeClientEmail(input.clientEmail);
        if (input.clientId !== null) {
            const existing = await this.portals.findClient(
                BigInt(input.clientId),
            );
            if (!existing) {
                throw new NotFoundException('Организация-клиент не найдена');
            }
            return { existing, name, email };
        }
        if (!name) {
            throw new UserInputException(
                'Укажите название организации или выберите её из списка',
            );
        }
        const existing = email
            ? await this.portals.findClientByEmail(email)
            : null;
        return { existing, name, email };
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
}

/**
 * Портал уже у той организации, которую подключают? Без email повторный
 * вызов узнаётся по названию: первый вызов эту организацию и создал.
 */
function isSameClient(owner: ClientRef, wanted: WantedClient): boolean {
    if (wanted.existing) return wanted.existing.id === owner.id;
    return (
        wanted.email === null &&
        wanted.name.toLowerCase() === owner.name.trim().toLowerCase()
    );
}

function startedOf(
    portalId: bigint,
    domain: string,
    client: ClientRef,
    createdClient: boolean,
    createdPortal: boolean,
): StartedConnection {
    return {
        portalId: Number(portalId),
        domain,
        clientId: Number(client.id),
        clientName: client.name,
        createdClient,
        createdPortal,
    };
}
