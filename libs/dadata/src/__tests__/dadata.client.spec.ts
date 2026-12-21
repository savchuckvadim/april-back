import { DadataClient } from '../dadata.client';
import {
    DadataBadResponseError,
    DadataValidationError,
} from '../dadata.errors';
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

    it('ИНН с неверной контрольной суммой не доходит до сети', async () => {
        await expect(client.findPartyByInn('7707083892')).rejects.toThrow(
            /контрольной суммы/,
        );
        expect(post).not.toHaveBeenCalled();
    });

    it('КПП с буквами уходит в запрос', async () => {
        respond(LEGAL_PARTY);
        await client.findPartyByInn('7707083893', { kpp: '7736ab001' });
        expect((post.mock.calls[0] as unknown[])[1]).toMatchObject({
            kpp: '7736AB001',
        });
    });

    it.each([
        [NaN, 10],
        [Infinity, 10],
        [-Infinity, 10],
        [2.5, 2],
        [1000, 300],
        [-5, 1],
        ['5' as unknown as number, 10],
        [0, 1],
        [-4, 1],
        [301, 300],
        [7, 7],
    ])('count %p уходит в запрос как %p', async (count, expected) => {
        respond(LEGAL_PARTY);
        await client.findPartyByInn('7707083893', { count });
        expect((post.mock.calls[0] as unknown[])[1]).toMatchObject({
            count: expected,
        });
    });

    it('записи без ИНН пропускаются', async () => {
        respond({ type: 'LEGAL' }, { inn: '', type: 'LEGAL' }, LEGAL_PARTY);
        const result = await client.findPartyByInn('7707083893');
        expect(result).toHaveLength(1);
        expect(result[0].inn).toBe('7719402047');
    });

    it.each([['WHAT'], [undefined], [null], [5]])(
        'запись с ИНН и неизвестным типом (%p) отдаётся с type null',
        async type => {
            respond({ ...LEGAL_PARTY, type }, LEGAL_PARTY);
            const result = await client.findPartyByInn('7707083893');
            expect(result.map(item => item.type)).toEqual([null, 'LEGAL']);
            expect(result[0].inn).toBe('7719402047');
        },
    );

    it('непустой ответ без единой годной записи — DadataBadResponseError, пустой — «не найдено»', async () => {
        respond({ foo: 1 });
        await expect(
            client.findPartyByInn('7707083893'),
        ).rejects.toBeInstanceOf(DadataBadResponseError);
        await expect(client.suggestParty('x')).rejects.toBeInstanceOf(
            DadataBadResponseError,
        );
        await expect(client.findBankByBic('044525225')).rejects.toBeInstanceOf(
            DadataBadResponseError,
        );
        respond();
        await expect(client.findPartyByInn('7707083893')).resolves.toEqual([]);
        await expect(client.findBankByBic('044525225')).resolves.toBeNull();
    });

    it('банк: пропускает записи без БИК, берёт первую годную', async () => {
        respond({ name: { payment: 'x' } }, BANK);
        const bank = await client.findBankByBic('044525225');
        expect(bank?.bic).toBe('044525225');
        expect(bank?.registrationNumber).toBe('1481');
        respond({ name: { payment: 'x' } });
        await expect(client.findBankByBic('044525225')).rejects.toBeInstanceOf(
            DadataBadResponseError,
        );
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
