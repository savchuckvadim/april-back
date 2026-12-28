import {
    orkCommunicationCode,
    orkEventTypeCode,
    orkInitiativeCode,
} from '../lib/ork-codes.util';

describe('коды формы → коды «ОРК История»', () => {
    it('тип события, в том числе переименованные', () => {
        expect(orkEventTypeCode('edu')).toBe('et_ork_edu');
        expect(orkEventTypeCode('commer')).toBe('et_ork_info');
    });

    it('коммуникация и инициатива', () => {
        expect(orkCommunicationCode('face')).toBe('ec_ork_face');
        expect(orkInitiativeCode('incoming')).toBe('ei_ork_incoming');
    });

    it('не указано или незнакомо — исходящий звонок', () => {
        for (const code of [undefined, 'голубь']) {
            expect(orkCommunicationCode(code)).toBe('ec_ork_call');
            expect(orkInitiativeCode(code)).toBe('ei_ork_outgoing');
        }
    });
});
