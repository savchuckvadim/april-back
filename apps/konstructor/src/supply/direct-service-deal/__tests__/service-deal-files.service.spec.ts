import type { InitSupplyFileService } from '../../init-supply/services/file/init-supply-file.service';
import { ServiceDealFilesService } from '../services/service-deal-files.service';
import {
    fieldsWithout,
    formItem,
    makeBitrix,
    makeDto,
    makePortalModel,
    makeSteps,
    SERVICE_DEAL_ID,
} from './handover.fixtures';

const REPORT_URL = 'https://api.konstructor.april-app.ru/api/files/t';

const setup = () => {
    const files = {
        downloadFileAndConvertToBase64: jest
            .fn()
            .mockResolvedValue(['Отчёт.docx', 'UkVQ']),
        resolveFormFile: jest
            .fn()
            .mockImplementation((item: { code: string }) =>
                Promise.resolve([`${item.code}.pdf`, 'RklMRQ==']),
            ),
    };
    const fake = makeBitrix();
    const steps = makeSteps();
    const upload = (over: { withoutFields?: string[]; file?: string } = {}) =>
        new ServiceDealFilesService(
            files as unknown as InitSupplyFileService,
        ).upload({
            dto: makeDto({
                file: over.file ?? REPORT_URL,
                supplyReport: [
                    formItem({ code: 'current_contract', name: 'Договор' }),
                    formItem({ code: 'current_invoice', name: 'Счёт' }),
                ],
            }),
            bitrix: fake.bitrix,
            portalModel: makePortalModel({
                fields: fieldsWithout(...(over.withoutFields ?? [])),
            }),
            serviceDealId: SERVICE_DEAL_ID,
            steps,
        });
    return { files, steps, upload, deal: fake.deal };
};

describe('файлы сервисной сделки', () => {
    it('отчёт, договор и счёт пишутся по одному в поля сделки', async () => {
        const { deal, steps, upload } = setup();

        await upload();

        expect(deal.update.mock.calls).toEqual([
            [
                SERVICE_DEAL_ID,
                { UF_CRM_CURRENT_SUPLY: { fileData: ['Отчёт.docx', 'UkVQ'] } },
            ],
            [
                SERVICE_DEAL_ID,
                {
                    UF_CRM_CURRENT_CONTRACT: {
                        fileData: ['current_contract.pdf', 'RklMRQ=='],
                    },
                },
            ],
            [
                SERVICE_DEAL_ID,
                {
                    UF_CRM_CURRENT_INVOICE: {
                        fileData: ['current_invoice.pdf', 'RklMRQ=='],
                    },
                },
            ],
        ]);
        expect(steps.warnings).toEqual([]);
    });

    it('поля отчёта на портале нет: файл пропускается без замечания', async () => {
        const { files, deal, steps, upload } = setup();

        await upload({ withoutFields: ['current_suply'] });

        expect(files.downloadFileAndConvertToBase64).not.toHaveBeenCalled();
        expect(deal.update).toHaveBeenCalledTimes(2);
        expect(steps.warnings).toEqual([]);
    });

    it('один файл не скачался: остальные записаны, причина в замечаниях', async () => {
        const { files, deal, steps, upload } = setup();
        files.downloadFileAndConvertToBase64.mockRejectedValue(
            new Error('404'),
        );

        await upload();

        expect(deal.update).toHaveBeenCalledTimes(2);
        expect(steps.warnings).toEqual([
            'Файл «Отчёт о поставке» не скачан: 404',
        ]);
    });

    it('Битрикс не принял файл: остальные всё равно записываются', async () => {
        const { deal, steps, upload } = setup();
        deal.update.mockRejectedValueOnce(new Error('timeout'));

        await upload();

        expect(deal.update).toHaveBeenCalledTimes(3);
        expect(steps.warnings).toEqual([
            'Файл «Отчёт о поставке» не записан в сервисную сделку: timeout',
        ]);
    });
});
