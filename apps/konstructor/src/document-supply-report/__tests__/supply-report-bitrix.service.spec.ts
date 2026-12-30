import { BitrixService } from '@lib/bitrix';
import { SupplyReportBitrixService } from '../services/bitrix/supply-report-bitrix.service';

/**
 * Комментарий со ссылками на отчёт о поставке: пишется в сделку через
 * Битрикс портала из запроса, по домену.
 */
describe('SupplyReportBitrixService: комментарий в таймлайн сделки', () => {
    const DOMAIN = 'gsr.bitrix24.ru';
    const DOCX = 'https://api.example.test/api/files/report.docx';
    const PDF = 'https://api.example.test/api/files/report.pdf';

    let init: jest.Mock;
    let call: jest.Mock;
    let service: SupplyReportBitrixService;

    beforeEach(() => {
        init = jest.fn();
        call = jest.fn().mockResolvedValue({ result: 1 });
        service = new SupplyReportBitrixService({
            init,
            api: { call },
        } as unknown as BitrixService);
    });

    it('готовит Битрикс по домену из запроса', async () => {
        await service.addTimelineComment(DOMAIN, '20700', 'report.docx', DOCX);

        expect(init).toHaveBeenCalledWith(DOMAIN);
    });

    it('Word и PDF: обе ссылки одним комментарием в сделку', async () => {
        await service.addTimelineComment(
            DOMAIN,
            '20700',
            'report.docx',
            DOCX,
            PDF,
        );

        expect(call).toHaveBeenCalledTimes(1);
        expect(call).toHaveBeenCalledWith('crm.timeline.comment.add', {
            fields: {
                ENTITY_ID: '20700',
                ENTITY_TYPE: 'deal',
                COMMENT:
                    `<a href="${DOCX}" target="_blank">report.docx</a>\n` +
                    `<a href="${PDF}" target="_blank">report.pdf</a>`,
            },
        });
    });

    it('без PDF в комментарии одна ссылка', async () => {
        await service.addTimelineComment(DOMAIN, '20700', 'report.pdf', PDF);

        expect(call).toHaveBeenCalledWith('crm.timeline.comment.add', {
            fields: {
                ENTITY_ID: '20700',
                ENTITY_TYPE: 'deal',
                COMMENT: `<a href="${PDF}" target="_blank">report.pdf</a>`,
            },
        });
    });

    it('Битрикс отказал — ошибка с причиной уходит наверх', async () => {
        call.mockRejectedValue(new Error('нет прав'));

        await expect(
            service.addTimelineComment(DOMAIN, '20700', 'report.docx', DOCX),
        ).rejects.toThrow(
            'Не удалось добавить комментарий в таймлайн: нет прав',
        );
    });
});
