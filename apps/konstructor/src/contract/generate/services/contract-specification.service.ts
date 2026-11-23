import { Injectable } from '@nestjs/common';
import {
    parseSpecificationLines,
    type FlatSpecification,
    type SpecificationLine,
} from '../lib/specification-lines.util';

@Injectable()
export class ContractSpecificationService {
    constructor() {}

    /** Плоский разбор строк спецификации (`contractSpecificationState.items`) по `code`. */
    public getSpecification(
        domain: string,
        specification: { items: readonly SpecificationLine[] },
    ): FlatSpecification {
        return parseSpecificationLines(domain, specification.items);
    }
}
