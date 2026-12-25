import { ConflictException, Injectable, Logger } from '@nestjs/common';
import { Portal } from 'generated/prisma';
import { parsePortalDomain, requirePortalDomain } from './portal-domain.util';
import {
    NewPortalRow,
    PortalRegistrationRepository,
    RegisteredPortal,
} from './portal-registration.repository';

/** Новый портал; домен — в любом виде. */
export interface RegisterPortalInput extends Omit<NewPortalRow, 'number'> {
    /** Порядковый номер портала; не задан — 0. */
    number?: number;
}

/**
 * Заведение портала сотрудником April: единственное место, где новая
 * строка `portals` появляется из админки — и формой портала, и кнопкой
 * «Начать подключение». Портал создаётся с умолчаниями базы: заведён
 * вручную, одобрение не нужно.
 */
@Injectable()
export class PortalRegistrationService {
    private readonly logger = new Logger(PortalRegistrationService.name);

    constructor(private readonly portals: PortalRegistrationRepository) {}

    /**
     * Портал с таким доменом, в каком бы виде тот ни был записан.
     * @throws UserInputException — ввод не похож на домен
     */
    async findByDomain(rawDomain: string): Promise<RegisteredPortal | null> {
        const domain = requirePortalDomain(rawDomain);
        const candidates = await this.portals.findDomainCandidates(domain);
        const same = candidates.filter(
            portal => parsePortalDomain(portal.domain ?? '') === domain,
        );
        // Дубли из старых времён: приложения находят портал по точному домену.
        return same.find(portal => portal.domain === domain) ?? same[0] ?? null;
    }

    /**
     * Завести портал.
     * @throws UserInputException — ввод не похож на домен
     * @throws ConflictException — портал с таким доменом уже есть
     */
    async create(input: RegisterPortalInput): Promise<Portal> {
        const domain = requirePortalDomain(input.domain);
        const existing = await this.findByDomain(domain);
        if (existing) throw new ConflictException(duplicateMessage(existing));
        const portal = await this.portals.create({
            ...input,
            domain,
            number: input.number ?? 0,
        });
        this.logger.log(`Заведён портал ${domain} (id ${portal.id})`);
        return portal;
    }
}

function duplicateMessage(portal: RegisteredPortal): string {
    const owner = portal.clients
        ? `организация «${portal.clients.name}»`
        : 'организация не указана';
    return `Портал ${portal.domain} уже заведён (№ ${portal.id}, ${owner}) — откройте его карточку вместо создания нового`;
}
