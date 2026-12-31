import { Injectable, Logger } from '@nestjs/common';
import { InfoblockService } from '@lib/garant/infoblock';
import type { ErCatalogPacket } from '../lib/specification-er.util';

/** Группа каталога с пакетами энциклопедий решений. */
const ER_PACKET_GROUP_CODE = 'per';

/** Пакеты ЭР каталога с составом: по ним документы раскрывают название пакета. */
@Injectable()
export class ErPacketCatalogService {
    private readonly logger = new Logger(ErPacketCatalogService.name);

    constructor(private readonly infoblocks: InfoblockService) {}

    /**
     * Состав пакета дополняет документ, поэтому сбой чтения каталога его не
     * отменяет: список пуст, печатаются одни названия пакетов.
     */
    async getPackets(): Promise<ErCatalogPacket[]> {
        try {
            const packets =
                await this.infoblocks.getPackagesByGroup(ER_PACKET_GROUP_CODE);
            return packets.map(packet => ({
                name: packet.name,
                title: packet.title,
                ers: (packet.packageInfoblocks ?? []).map(er => ({
                    name: er.name,
                    title: er.title,
                })),
            }));
        } catch (error) {
            this.logger.warn(
                `Состав пакетов ЭР не прочитан из каталога: ${error instanceof Error ? error.message : String(error)}`,
            );
            return [];
        }
    }
}
