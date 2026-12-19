import type { HttpRouter } from '../../../platform/http/router.ts';
import { NotFoundError, ValidationError } from '../../../shared/errors.ts';
import type {
  ChargeOrderInput,
  CreateAccountInput,
  DepositInput,
  FinanceContract,
} from '../public/contract.ts';

export function registerFinanceHttpRoutes(router: HttpRouter, service: FinanceContract): void {
  router.get('/api/finance/accounts', async (req) => {
    const accounts = await service.listAccounts({ correlationId: req.correlationId });
    return { status: 200, body: { data: accounts } };
  });

  router.post('/api/finance/accounts', async (req) => {
    const body = req.body as Partial<CreateAccountInput>;
    if (typeof body.customerId !== 'string' || typeof body.holderName !== 'string') {
      throw new ValidationError('Campos obrigatórios: customerId (string), holderName (string).');
    }

    const account = await service.createAccount(
      {
        customerId: body.customerId,
        holderName: body.holderName,
        initialBalanceCents: body.initialBalanceCents,
        creditLimitCents: body.creditLimitCents,
      },
      { correlationId: req.correlationId },
    );

    return { status: 201, body: { data: account } };
  });

  router.get('/api/finance/accounts/:customerId', async (req) => {
    const account = await service.getAccountByCustomer(req.params.customerId, {
      correlationId: req.correlationId,
    });
    if (!account) {
      throw new NotFoundError(`Conta financeira não encontrada para '${req.params.customerId}'.`);
    }
    return { status: 200, body: { data: account } };
  });

  router.post('/api/finance/accounts/:customerId/deposit', async (req) => {
    const body = req.body as Partial<DepositInput>;
    if (typeof body.amountCents !== 'number') {
      throw new ValidationError('Campo obrigatório: amountCents (number).');
    }

    const updated = await service.deposit(
      {
        customerId: req.params.customerId,
        amountCents: body.amountCents,
        description: body.description,
      },
      { correlationId: req.correlationId },
    );

    return { status: 200, body: { data: updated } };
  });

  router.get('/api/finance/accounts/:customerId/ledger', async (req) => {
    const entries = await service.listLedgerEntries(req.params.customerId, {
      correlationId: req.correlationId,
    });
    return { status: 200, body: { data: entries } };
  });

  router.post('/api/finance/payments/:paymentId/refund', async (req) => {
    const body = req.body as { reason?: string };
    const refunded = await service.refundPayment(
      req.params.paymentId,
      body.reason ?? 'Estorno solicitado via API',
      { correlationId: req.correlationId },
    );
    return { status: 200, body: { data: refunded } };
  });
}

export function registerFinanceInternalRoutes(router: HttpRouter, service: FinanceContract): void {
  router.post('/_internal/finance/create-account', async (req) => ({
    status: 200,
    body: await service.createAccount(req.body as CreateAccountInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/finance/get-account-by-customer', async (req) => {
    const { customerId } = req.body as { customerId: string };
    return {
      status: 200,
      body: await service.getAccountByCustomer(customerId, {
        correlationId: req.correlationId,
      }),
    };
  });

  router.post('/_internal/finance/list-accounts', async (req) => ({
    status: 200,
    body: await service.listAccounts({ correlationId: req.correlationId }),
  }));

  router.post('/_internal/finance/deposit', async (req) => ({
    status: 200,
    body: await service.deposit(req.body as DepositInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/finance/charge-order', async (req) => ({
    status: 200,
    body: await service.chargeOrder(req.body as ChargeOrderInput, {
      correlationId: req.correlationId,
    }),
  }));

  router.post('/_internal/finance/refund-payment', async (req) => {
    const { paymentId, reason } = req.body as { paymentId: string; reason: string };
    return {
      status: 200,
      body: await service.refundPayment(paymentId, reason, {
        correlationId: req.correlationId,
      }),
    };
  });

  router.post('/_internal/finance/list-ledger-entries', async (req) => {
    const { customerId } = req.body as { customerId: string };
    return {
      status: 200,
      body: await service.listLedgerEntries(customerId, {
        correlationId: req.correlationId,
      }),
    };
  });
}
