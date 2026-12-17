import type { DealSendFieldDto } from '../dto/deal-send.dto';
import { withoutRetiredDealFields } from '../lib/deal-retired-fields.util';

const field = (
    code: string,
    appType?: DealSendFieldDto['appType'],
): DealSendFieldDto =>
    ({ code, ...(appType ? { appType } : {}), value: 'x' }) as DealSendFieldDto;

describe('withoutRetiredDealFields — что конструктор больше не пишет в сделку', () => {
    it('снимает «Примечание» и «Примечание 3» с любым appType', () => {
        expect(
            withoutRetiredDealFields([
                field('note', 'product'),
                field('note_3'),
            ]),
        ).toEqual([]);
    });

    it('снимает списки состава комплекта, в том числе без appType (легаси-фронт)', () => {
        const codes = [
            'npa',
            'la',
            'c',
            'sp',
            'er',
            'per',
            'erinpac',
            'lt',
            'plt',
            'ltinpac',
            'free_blocks',
            'star',
        ];
        expect(
            withoutRetiredDealFields([
                ...codes.map(code => field(code, 'update')),
                ...codes.map(code => field(code)),
            ]),
        ).toEqual([]);
    });

    it('у consalting снимает только список, «Правовой Консалтинг» остаётся', () => {
        const kept = field('consalting', 'product');

        expect(
            withoutRetiredDealFields([field('consalting', 'update'), kept]),
        ).toEqual([kept]);
    });

    it('комплект, поставка, договор и короткие реквизиты остаются', () => {
        const kept = [
            field('complect_name', 'product'),
            field('supply', 'product'),
            field('supply_for_contract', 'product'),
            field('contract_type', 'document'),
            field('abonement_time', 'product'),
            field('hdd', 'product'),
            field('way', 'product'),
            field('logins_quantity', 'product'),
            field('offer_supply_q', 'product'),
            field('document_provider', 'document'),
        ];

        expect(withoutRetiredDealFields(kept)).toEqual(kept);
    });
});
