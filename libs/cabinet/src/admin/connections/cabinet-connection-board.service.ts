import { Injectable } from '@nestjs/common';
import { CabinetPortalRepository } from '../../persistence/cabinet-portal.repository';
import { ConnectionFlowFactsReader } from '../connection-flow/connection-flow-facts.reader';
import {
    compareBoardPortals,
    ConnectionBoard,
    toBoardClient,
    toBoardPortal,
} from './connection-board.view';

/**
 * Доска подключений: все порталы с состоянием шагов и клиенты, у которых
 * портала ещё нет. Шаги считаются тем же кодом, что в мастере портала;
 * число запросов к базе не растёт с числом порталов, в Битрикс24 доска не
 * ходит.
 */
@Injectable()
export class CabinetConnectionBoardService {
    constructor(
        private readonly facts: ConnectionFlowFactsReader,
        private readonly portals: CabinetPortalRepository,
    ) {}

    async board(): Promise<ConnectionBoard> {
        const [facts, clients] = await Promise.all([
            this.facts.read(),
            this.portals.listClientsWithoutPortal(),
        ]);
        return {
            portals: facts.map(toBoardPortal).sort(compareBoardPortals),
            clientsWithoutPortal: clients.map(toBoardClient),
        };
    }
}
