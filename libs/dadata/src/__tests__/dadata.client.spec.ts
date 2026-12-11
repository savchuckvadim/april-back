import { DadataClient } from '../dadata.client';
import { DadataValidationError } from '../dadata.errors';
import { DadataHttpTransport } from '../dadata-http.transport';
import { BANK, INDIVIDUAL_PARTY, LEGAL_PARTY } from './dadata.fixtures';

describe('DadataClient', () => {
    let post: jest.Mock;
    let client: DadataClient;

    beforeEach(() => {
        post = jest.fn();
        client = new DadataClient({ post } as unknown as DadataHttpTransport);
    });

    const respond = (...data: object[]) =>
        post.mockResolvedValue(data.map(item => ({ data: item })));

    it('findPartyByInn: маппит ответ, шлёт нормализованный ИНН', async () => {
        respond(LEGAL_PARTY);
        const result = await client.findPartyByInn(' 7719 402047');
        expect(result).toHaveLength(1);
        expect(result[0].shortName).toBe('ООО "МОТОРИКА"');
        expect(post).toHaveBeenCalledWith('findById/party', {
            query: '7719402047',
            count: 10,
        });
    });

    it('findPartyByInn: kpp и type уходят в запрос', async () => {
        respond(INDIVIDUAL_PARTY);
        await client.findPartyByInn('784806113663', {
            kpp: '773601001',
            type: 'INDIVIDUAL',
            count: 1000,
        });
        expect(post).toHaveBeenCalledWith('findById/party', {
            query: '784806113663',
            count: 300,
            kpp: '773601001',
            type: 'INDIVIDUAL',
        });
    });

    it('ничего не найдено — пустой массив', async () => {
        respond();
        await expect(client.findPartyByInn('7707083893')).resolves.toEqual([]);
    });

    it('плохой ИНН/КПП не доходит до сети', async () => {
        await expect(client.findPartyByInn('123')).rejects.toBeInstanceOf(
            DadataValidationError,
        );
        await expect(
            client.findPartyByInn('7707083893', { kpp: '1' }),
        ).rejects.toBeInstanceOf(DadataValidationError);
        await expect(client.findPartyByOgrn('1')).rejects.toBeInstanceOf(
            DadataValidationError,
        );
        expect(post).not.toHaveBeenCalled();
    });

    it('findPartyByOgrn ищет по ОГРН', async () => {
        respond(LEGAL_PARTY);
        await client.findPartyByOgrn('1157746078984');
        expect((post.mock.calls[0] as unknown[])[1]).toMatchObject({
            query: '1157746078984',
        });
    });

    it('findBankByBic: банк или null', async () => {
        respond(BANK);
        const bank = await client.findBankByBic('044525225');
        expect(bank?.correspondentAccount).toBe('30101810400000000225');
        expect(post).toHaveBeenCalledWith('findById/bank', {
            query: '044525225',
        });
        respond();
        await expect(client.findBankByBic('044525225')).resolves.toBeNull();
        await expect(client.findBankByBic('12')).rejects.toBeInstanceOf(
            DadataValidationError,
        );
    });

    it('suggestParty: подсказки по названию; пустой запрос — ошибка', async () => {
        respond(LEGAL_PARTY);
        const result = await client.suggestParty(' Моторика ', { count: 3 });
        expect(result[0].inn).toBe('7719402047');
        expect(post).toHaveBeenCalledWith('suggest/party', {
            query: 'Моторика',
            count: 3,
        });
        await expect(client.suggestParty('  ')).rejects.toBeInstanceOf(
            DadataValidationError,
        );
    });
});
