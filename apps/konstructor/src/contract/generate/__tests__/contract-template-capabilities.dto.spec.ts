import 'reflect-metadata';
import { plainToInstance } from 'class-transformer';
import { validate, ValidationError } from 'class-validator';
import {
    ContractTemplateCapabilitiesDto,
    ContractTemplateCapabilitiesRequestDto,
} from '../dto/contract-template-capabilities.dto';

const flatten = (errors: ValidationError[], prefix = ''): string[] =>
    errors.flatMap(error => {
        const path = prefix ? `${prefix}.${error.property}` : error.property;
        return [
            ...(error.constraints ? [path] : []),
            ...flatten(error.children ?? [], path),
        ];
    });

type Constructor<T> = new () => T;

/** Как в bootstrap-app: неявные преобразования и whitelist. */
const check = async <T extends object>(type: Constructor<T>, body: object) => {
    const dto = plainToInstance(type, body, {
        enableImplicitConversion: true,
    });
    const errors = await validate(dto, {
        whitelist: true,
        forbidUnknownValues: false,
    });
    return { dto, paths: flatten(errors) };
};

describe('ContractTemplateCapabilitiesRequestDto', () => {
    const body = {
        domain: 'gsr.bitrix24.ru',
        providerId: 12,
        contractType: 'service',
        clientType: 'org',
        supplyType: 'internet',
    };

    it('полный запрос допустим', async () => {
        const { paths } = await check(
            ContractTemplateCapabilitiesRequestDto,
            body,
        );

        expect(paths).toEqual([]);
    });

    it('вид поставки необязателен', async () => {
        const { supplyType: _skipped, ...withoutSupply } = body;
        void _skipped;
        const { paths } = await check(
            ContractTemplateCapabilitiesRequestDto,
            withoutSupply,
        );

        expect(paths).toEqual([]);
    });

    it.each(['domain', 'providerId', 'contractType', 'clientType'])(
        'без поля %s — ошибка',
        async field => {
            const broken: Record<string, unknown> = { ...body };
            delete broken[field];
            const { paths } = await check(
                ContractTemplateCapabilitiesRequestDto,
                broken,
            );

            expect(paths).toContain(field);
        },
    );

    it('неизвестный вид поставки — ошибка', async () => {
        const { paths } = await check(ContractTemplateCapabilitiesRequestDto, {
            ...body,
            supplyType: 'local',
        });

        expect(paths).toContain('supplyType');
    });

    it('ответ описан в Swagger: id шаблона и три признака, все по-русски', () => {
        for (const property of [
            'templateId',
            'supportsSpecifications',
            'supportsGarants',
            'supportsProductRows',
        ]) {
            const meta: unknown = Reflect.getMetadata(
                'swagger/apiModelProperties',
                ContractTemplateCapabilitiesDto.prototype,
                property,
            );
            expect(JSON.stringify(meta)).toMatch(/"description":"[^"]*[а-яё]/i);
        }
    });
});
