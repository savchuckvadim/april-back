import { Test, TestingModule } from '@nestjs/testing';
import { WsGateway } from './ws.gateway';
import { WsService } from './ws.service';
import { WsRelayService } from './ws-relay.service';

describe('WsGateway', () => {
    let gateway: WsGateway;

    beforeEach(async () => {
        const relayStub = {
            isEnabled: jest.fn().mockReturnValue(false),
            onMessage: jest.fn(),
            setLocalSocketsProvider: jest.fn(),
        };
        const module: TestingModule = await Test.createTestingModule({
            providers: [
                WsGateway,
                WsService,
                { provide: WsRelayService, useValue: relayStub },
            ],
        }).compile();

        gateway = module.get<WsGateway>(WsGateway);
    });

    it('should be defined', () => {
        expect(gateway).toBeDefined();
    });
});
