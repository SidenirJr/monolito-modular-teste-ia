import { invokeRemoteModuleRpc } from '../../../platform/transport/rpc-client.ts';
import type { ExecutionContext } from '../../../shared/types.ts';
import type { OrderDto, OrdersContract, PlaceOrderInput } from './contract.ts';

export class HttpOrdersClient implements OrdersContract {
  private readonly baseUrl: string;

  constructor(baseUrl: string) {
    this.baseUrl = baseUrl;
  }

  placeOrder(input: PlaceOrderInput, ctx: ExecutionContext): Promise<OrderDto> {
    return invokeRemoteModuleRpc<OrderDto>({
      targetModule: 'orders',
      baseUrl: this.baseUrl,
      operation: 'place-order',
      payload: input,
      correlationId: ctx.correlationId,
    });
  }

  getOrder(orderId: string, ctx: ExecutionContext): Promise<OrderDto | null> {
    return invokeRemoteModuleRpc<OrderDto | null>({
      targetModule: 'orders',
      baseUrl: this.baseUrl,
      operation: 'get-order',
      payload: { orderId },
      correlationId: ctx.correlationId,
    });
  }

  listOrders(ctx: ExecutionContext): Promise<ReadonlyArray<OrderDto>> {
    return invokeRemoteModuleRpc<ReadonlyArray<OrderDto>>({
      targetModule: 'orders',
      baseUrl: this.baseUrl,
      operation: 'list-orders',
      payload: {},
      correlationId: ctx.correlationId,
    });
  }

  cancelOrder(orderId: string, reason: string, ctx: ExecutionContext): Promise<OrderDto> {
    return invokeRemoteModuleRpc<OrderDto>({
      targetModule: 'orders',
      baseUrl: this.baseUrl,
      operation: 'cancel-order',
      payload: { orderId, reason },
      correlationId: ctx.correlationId,
    });
  }
}
