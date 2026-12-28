import { BadRequestException } from '@nestjs/common';
import { CONTRACT_LTYPE } from '@app/konstructor/document-generate/type/contract.type';
import { buildGarants } from '../lib/garant-specification.util';
import { parseSpecificationLines } from '../lib/specification-lines.util';
import {
    FIXTURE_DOMAIN,
    garantSet,
    JURIST,
    LEGAL_TECH,
    OFFICE,
} from './fixtures/contract-request.fixture';

const GSR = 'gsr.bitrix24.ru';

const three = garantSet([OFFICE, JURIST, LEGAL_TECH]);

const input = (domain = FIXTURE_DOMAIN) => ({
    domain,
    contractType: CONTRACT_LTYPE.SERVICE,
    rows: three.rows,
    flat: parseSpecificationLines(domain, three.items),
});

describe('buildGarants: запрос без разделов', () => {
    it('один Гарант собран из сегодняшних плоских полей спецификации', () => {
        const base = input();
        const garants = buildGarants({ ...base, sections: undefined });

        expect(garants).toEqual([
            {
                garant_number: 1,
                complect_name: base.flat.complect_name,
                infoblocks: base.flat.infoblocks,
                legal_techs: base.flat.legal_techs,
                specification_services: base.flat.specification_services,
                specification_pk: base.flat.specification_pk,
                supply_contract: base.flat.supply_contract,
                supply_comment_1: base.flat.supply_comment_1,
                logins_quantity: base.flat.logins_quantity,
            },
        ]);
    });

    it('пустой список разделов даёт того же единственного Гаранта, массив не бывает пустым', () => {
        const garants = buildGarants({ ...input(), sections: [] });

        expect(garants).toHaveLength(1);
        expect(garants[0].garant_number).toBe(1);
    });
});

describe('buildGarants: три Гаранта общего набора', () => {
    const garants = buildGarants({ ...input(), sections: three.sections });

    it('по блоку на каждый раздел, номера с единицы', () => {
        expect(garants.map(garant => garant.garant_number)).toEqual([1, 2, 3]);
        expect(garants.map(garant => garant.complect_name)).toEqual([
            OFFICE.title,
            JURIST.title,
            LEGAL_TECH.title,
        ]);
    });

    it('название Гаранта — чистый заголовок раздела на любом портале', () => {
        expect(garants[0].complect_name).toBe(OFFICE.title);
        const gsr = buildGarants({ ...input(GSR), sections: three.sections });
        expect(gsr[0].complect_name).toBe(OFFICE.title);
    });

    it('у Гаранта из плоских данных название прежнее: с обёрткой, как у плоского complect_name', () => {
        const base = input();
        const [garant] = buildGarants({ ...base, sections: undefined });

        expect(garant.complect_name).toBe(base.flat.complect_name);
        expect(garant.complect_name).toMatch(/^\n/);
    });

    it('информационные блоки — только из наполнения своего Гаранта', () => {
        expect(garants[0].infoblocks).toContain(
            'Региональное законодательство',
        );
        expect(garants[0].infoblocks).toContain('Энциклопедия решений. Налоги');
        expect(garants[1].infoblocks).toContain('Судебная практика');
        expect(garants[1].infoblocks).not.toContain(
            'Региональное законодательство',
        );
        expect(garants[2].infoblocks).not.toContain('Судебная практика');
    });

    it('Legal Tech и другие сервисы есть только у Гаранта с такими группами', () => {
        expect(garants[0].legal_techs).toBe('');
        expect(garants[1].legal_techs).toBe('');
        expect(garants[2].legal_techs).toBe(
            '\nСутяжник\nКонструктор правовых документов\n',
        );
        expect(garants[0].specification_services).toBe('');
        expect(garants[2].specification_services).toContain(
            'СТАР. Пакет «Старт»',
        );
    });

    it('правовая поддержка — из группы консалтинга своего раздела', () => {
        expect(garants[0].specification_pk).toBe('');
        expect(garants[1].specification_pk).toBe(
            'Правовая поддержка: Горячая линия',
        );
        expect(garants[2].specification_pk).toBe('');
    });

    it('вид размещения, примечание и число доступов — из строки Гаранта по rowIndex', () => {
        expect(garants[0].supply_contract).toContain('Интернет-версия 3 ОД');
        expect(garants[1].supply_contract).toContain('Интернет-версия 5 ОД');
        expect(garants[0].supply_comment_1).toContain('доступов: 3');
        expect(garants[1].supply_comment_1).toContain('доступов: 5');
        expect(garants[0].logins_quantity).toBe('3 (логинов и паролей)');
        expect(garants[1].logins_quantity).toBe('5 (логинов и паролей)');
    });

    it('на другом портале информационные блоки идут одним полем «все блоки»', () => {
        const other = buildGarants({ ...input(GSR), sections: three.sections });

        expect(other[0].infoblocks).toContain('Законодательство России');
        expect(other[0].infoblocks).toContain('Региональное законодательство');
    });
});

describe('buildGarants: раздел и строка', () => {
    it('раздел без rowIndex берёт вид размещения из плоской спецификации набора', () => {
        const base = input();
        const [garant] = buildGarants({
            ...base,
            sections: [{ title: 'Офис', complect: three.sections[0].complect }],
        });

        expect(garant.supply_contract).toBe(base.flat.supply_contract);
        expect(garant.supply_comment_1).toBe(base.flat.supply_comment_1);
        expect(garant.logins_quantity).toBe(base.flat.logins_quantity);
        expect(garant.infoblocks).toContain('Региональное законодательство');
    });

    it('rowIndex за пределами rows — 400 с названием раздела и числом строк', () => {
        const run = () =>
            buildGarants({
                ...input(),
                sections: [{ ...three.sections[0], rowIndex: 7 }],
            });

        expect(run).toThrow(BadRequestException);
        expect(run).toThrow(/Раздел «.*Офис».*rowIndex 7.*строк: 3/);
    });

    it('строка без текстов поставки не роняет сборку: поставка берётся из плоской спецификации', () => {
        const base = input();
        const bare = { ...base.rows[0], currentSupply: undefined };
        const [garant] = buildGarants({
            ...base,
            rows: [bare as never],
            sections: [{ ...three.sections[0], rowIndex: 0 }],
        });

        expect(garant.supply_contract).toBe(base.flat.supply_contract);
    });
});
