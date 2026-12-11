import { Injectable } from '@nestjs/common';
import { WsService } from '@/core/ws';
import {
    DataImportWsEvent,
    dataImportRoom,
} from '../constants/data-import.const';

/** Полезная нагрузка WS-событий загрузки: без данных клиентов, только ход. */
export interface DataImportWsPayload {
    importId: string;
    domain: string;
    status: string;
    [key: string]: unknown;
}

/**
 * WS-события загрузки: запустившему — по socketId (как остальные тяжёлые
 * ручки приложения), всем на портале — в комнату портала.
 */
@Injectable()
export class DataImportNotifier {
    constructor(private readonly ws: WsService) {}

    notify(
        event: DataImportWsEvent,
        payload: DataImportWsPayload,
        socketId?: string | null,
    ): void {
        if (socketId) this.ws.sendToClient(socketId, { event, data: payload });
        this.ws.emitToRoom(dataImportRoom(payload.domain), event, payload);
    }
}
