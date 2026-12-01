import { Injectable } from '@nestjs/common';
import { CallPageLeadService } from '@lib/call-lib';
import { isLeaderViewer } from '../call-view/call-view.util';
import { RequesterAccessService } from '../domain/access/requester-access.service';

/**
 * Кто открыл страницу звонка — для вида разбора «рекомендации только
 * руководителям». Страница открывается по ссылке без входа, поэтому
 * руководителя узнаём только по его личному ключу к этому звонку (тот же,
 * что у личной страницы `.../lead/:lead`): подпись, срок, тот же звонок и
 * портал. Роль — по структуре отделов сейчас, не из ключа. Ключа нет,
 * он чужой, поддельный или просрочен — зритель не руководитель, страница
 * открывается без рекомендаций, а не с ошибкой.
 */
@Injectable()
export class CallPageViewerResolver {
    constructor(
        private readonly leads: CallPageLeadService,
        private readonly access: RequesterAccessService,
    ) {}

    async isLeader(
        domain: string,
        callToken: string,
        leadToken: string | undefined,
        nowMs: number = Date.now(),
    ): Promise<boolean> {
        if (leadToken === undefined || leadToken === '') return false;
        const check = this.leads.verify(callToken, leadToken, nowMs);
        if (check.status !== 'ok' || check.payload.d !== domain) return false;
        return isLeaderViewer(
            await this.access.resolve(domain, check.payload.u),
        );
    }
}
