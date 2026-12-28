import { consaltingFromComplect } from '../../specification-form/lib/contract-consalting.util';
import { parseSpecificationLines } from '../lib/specification-lines.util';
import { ContractSpecificationService } from '../services/contract-specification.service';
import { INFOBLOCK_GROUP_TYPE } from '@app/konstructor/document-generate/dto/complect/complect.type';
import type { ComplectDto } from '@app/konstructor/document-generate/dto/complect/complect.dto';
import type { ProductRowDto } from '@app/konstructor/document-generate/dto/product-row/product-row.dto';

const line = (code: string, value: string) => ({ code, value });

describe('parseSpecificationLines: плоский разбор по code', () => {
    it('портал «Гарант»: инфоблоки из больших и малых, остальные порталы — из общего поля', () => {
        const items = [
            line('specification_iblocks', 'Все\n'),
            line('specification_ismall', 'Малые\n'),
            line('specification_ibig', 'Большие\n'),
        ];

        expect(
            parseSpecificationLines('april-garant.bitrix24.ru', items)
                .infoblocks,
        ).toBe('Малые\n\nБольшие\n\n');
        expect(
            parseSpecificationLines('gsr.bitrix24.ru', items).infoblocks,
        ).toBe('Все\n\n');
    });

    it('название комплекта: на портале gsr как есть, на остальных в переводах строк', () => {
        const items = [line('complect_name', 'Офис \n')];

        expect(
            parseSpecificationLines('gsr.bitrix24.ru', items).complect_name,
        ).toBe('Офис \n');
        expect(
            parseSpecificationLines('other.bitrix24.ru', items).complect_name,
        ).toBe('\nОфис \n\n');
    });

    it('Legal Tech: бесплатный пакет, состав и платные пакеты, пустые пропускаются', () => {
        const flat = parseSpecificationLines('gsr.bitrix24.ru', [
            line('specification_lt_free', 'Малый пакет'),
            line('specification_lt_free_services', ' Сутяжник\n'),
            line('specification_lt_packet', ''),
            line('specification_lt_packet_2', 'Платный пакет'),
        ]);

        expect(flat.legal_techs).toBe(
            '\nМалый пакет\n\nСутяжник\n\nПлатный пакет\n',
        );
    });

    it('поставка, правовая поддержка и прочие поля читаются по своим кодам', () => {
        const flat = parseSpecificationLines('gsr.bitrix24.ru', [
            line('specification_supply', 'Интернет 3 ОД'),
            line('specification_supply_comment', 'Примечание'),
            line('specification_supply_quantity', '3'),
            line('specification_pk', 'Горячая линия'),
            line('specification_services', 'СТАР'),
            line('lic_long', 'Срок: 12'),
        ]);

        expect(flat).toMatchObject({
            supply_contract: 'Интернет 3 ОД\n',
            supply_comment_1: 'Примечание\n',
            logins_quantity: '3',
            specification_pk: 'Правовая поддержка: Горячая линия',
            specification_services: 'СТАР\n',
            lic_long: 'Срок: 12',
        });
    });

    it('без строк все поля пустые, а email интернет-версии — прочерк под ручку', () => {
        const flat = parseSpecificationLines('gsr.bitrix24.ru', []);

        expect(flat.infoblocks).toBe('');
        expect(flat.complect_name).toBe('');
        expect(flat.contract_internet_email).toMatch(/^_+$/);
    });

    it('сервис договора отдаёт тот же разбор', () => {
        const items = [line('specification_supply', 'Интернет 5 ОД')];

        expect(
            new ContractSpecificationService().getSpecification(
                'gsr.bitrix24.ru',
                {
                    items,
                },
            ),
        ).toEqual(parseSpecificationLines('gsr.bitrix24.ru', items));
    });
});

describe('consaltingFromComplect', () => {
    const group = (codes: string[]): ComplectDto[] => [
        {
            type: INFOBLOCK_GROUP_TYPE.CONSULTING,
            groupsName: 'Правовой консалтинг',
            value: codes.map(code => ({
                name: code,
                title: `Название ${code}`,
                code,
                checked: true,
                weight: 1,
            })),
        },
    ];
    const noRows: ProductRowDto[] = [];

    it('платный консалтинг имеет приоритет над горячей линией', () => {
        expect(
            consaltingFromComplect(group(['hotline', 'experts']), noRows).name,
        ).toBe('Название experts');
    });

    it('только горячая линия — её название', () => {
        expect(consaltingFromComplect(group(['hotline']), noRows).name).toBe(
            'Горячая Линия',
        );
    });

    it('горячая линия по флагу товара, когда группы консалтинга нет', () => {
        const rows = [
            { product: { withConsalting: true } },
        ] as unknown as ProductRowDto[];

        expect(consaltingFromComplect([], rows).name).toBe('Горячая Линия');
        expect(consaltingFromComplect([], noRows).name).toBe('');
    });
});
