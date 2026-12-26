// A local Tron for tests: java-tron, the node that runs the real one, alone on a network of its own where coins are worth
// nothing. It makes a block every three seconds, as Tron does. Two producers take turns, so a block can't be undone
// anymore once the next one is made. In front of it, one address for both of its APIs, as public servers have.
import { spawn } from 'node:child_process';
import { once } from 'node:events';
import { mkdtemp, readFile, rm, writeFile } from 'node:fs/promises';
import { createServer, request } from 'node:http';
import type { AddressInfo } from 'node:net';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { TronWeb, utils, type Types } from 'tronweb';
import token from './MockToken.json' with { type: 'json' };

const jar = process.env.JAVA_TRON;

/** Why tests on Tron can't run here, or false. In CI they never go missing in silence. */
export const noTron: string | false = jar || process.env.CI ? false : 'java-tron isn’t installed: put the path of its FullNode.jar in $JAVA_TRON, and its Java in $JAVA_HOME';

export interface LocalTron {
  url: string;
  usdt: string; // the test USDT, at another address each time: a test puts it in the network it uses
  /** Gives an address coins, in base units. */
  fund(address: string, coins: { TRX?: number; USDT?: bigint }): Promise<void>;
  has(address: string): Promise<{ TRX: number; USDT: bigint }>;
  tx(id: string): Promise<Types.TransactionInfo>;
  stop(): Promise<void>;
}

const someone = () => {
  const { privateKey, address } = utils.accounts.generateAccount();
  return { secret: privateKey.replace(/^0x/, ''), address: address.base58 };
};

/** Takes two ports: `port` and the next. */
export async function startLocalTron(port: number): Promise<LocalTron> {
  if (!jar) throw new Error('java-tron is needed: put the path of its FullNode.jar in $JAVA_TRON.');
  const dir = await mkdtemp(join(tmpdir(), 'utopia-tron-')), config = join(dir, 'node.conf'), rich = someone(), producers = [someone(), someone()];
  const account = (accountName: string, address: string, balance: string) => ({ accountName, accountType: 'AssetIssue', address, balance });
  await writeFile(config, JSON.stringify({
    // It talks to no other node. What isn't here is as in the file of defaults that java-tron carries.
    seed: { node: { ip: { list: [] } } },
    node: { fastForward: [], http: { fullNodePort: port, solidityPort: port + 1, PBFTEnable: false }, rpc: { enable: false, solidityEnable: false, PBFTEnable: false, minEffectiveConnection: 0 }, p2p: { version: 1 } },
    genesis: { block: {
      assets: [account('Zion', rich.address, '90000000000000000'), account('Sun', someone().address, '0'), account('Blackhole', someone().address, '-9223372036854775808')],
      witnesses: producers.map((p, i) => ({ address: p.address, url: `http://producer-${i}.local`, voteCount: 100 + i })),
    } },
    localwitness: producers.map((p) => p.secret),
    vm: { supportConstant: true },
    committee: { allowCreationOfContracts: 1, allowTvmTransferTrc10: 1, allowTvmConstantinople: 1, allowTvmSolidity059: 1, allowTvmIstanbul: 1, allowTvmLondon: 1, allowTvmShangHai: 1, allowTvmCancun: 1 },
  }), { mode: 0o600 });
  const java = process.env.JAVA_HOME ? join(process.env.JAVA_HOME, 'bin', 'java') : 'java';
  const node = spawn(java, ['-Xmx1g', '-jar', jar, '-c', config, '-d', join(dir, 'data'), '--witness', '--debug', '--p2p-disable', 'true'], { cwd: dir, stdio: 'ignore' });
  let failure: Error | undefined;
  node.on('error', (e) => (failure = e));
  const server = createServer((req, res) => {
    const to = request({ host: '127.0.0.1', port: req.url!.startsWith('/walletsolidity/') ? port + 1 : port, path: req.url, method: req.method, headers: req.headers }, (said) => said.pipe(res.writeHead(said.statusCode!, said.headers)));
    req.pipe(to.on('error', () => res.writeHead(502).end()));
  });
  const stop = async () => {
    server.close();
    if (node.exitCode === null && node.kill('SIGKILL')) await once(node, 'exit');
    await rm(dir, { recursive: true, force: true });
  };
  await new Promise<void>((r) => server.listen(0, '127.0.0.1', r));
  const url = `http://127.0.0.1:${(server.address() as AddressInfo).port}`, tron = new TronWeb({ fullHost: url, privateKey: rich.secret });

  /** Sends what the one who has it all does, and waits until a block has it. */
  const send = async (t: Types.Transaction): Promise<Types.TransactionInfo> => {
    const { result, code, message } = await tron.trx.sendRawTransaction(await tron.trx.sign(t));
    if (!result) throw new Error(`java-tron didn’t take a transaction: ${code} ${tron.toUtf8(message ?? '')}`);
    for (const until = Date.now() + 30_000; Date.now() < until; await new Promise((r) => setTimeout(r, 300))) {
      const info = await local.tx(t.txID);
      if (!info.id) continue;
      if (info.receipt.result && info.receipt.result !== 'SUCCESS') throw new Error(`A transaction failed on the local Tron: ${info.receipt.result} ${tron.toUtf8(info.resMessage ?? '')}`);
      return info;
    }
    throw new Error('A transaction never got into a block of the local Tron');
  };
  const local: LocalTron = {
    url,
    usdt: '',
    async fund(address, { TRX, USDT }) {
      const { transactionBuilder: build } = tron;
      await Promise.all([
        TRX && send(await build.sendTrx(address, TRX, rich.address)),
        USDT && send((await build.triggerSmartContract(local.usdt, 'mint(address,uint256)', { feeLimit: 1e9, txLocal: true }, [{ type: 'address', value: address }, { type: 'uint256', value: USDT }], rich.address)).transaction),
      ]);
    },
    async has(address) {
      const { constant_result } = await tron.transactionBuilder.triggerConstantContract(local.usdt, 'balanceOf(address)', {}, [{ type: 'address', value: address }], rich.address);
      return { TRX: await tron.trx.getUnconfirmedBalance(address), USDT: BigInt('0x' + constant_result[0]) };
    },
    tx: (id) => tron.trx.getUnconfirmedTransactionInfo(id),
    stop,
  };
  try {
    for (const until = Date.now() + 90_000; ; await new Promise((r) => setTimeout(r, 300))) {
      if ((await tron.trx.getCurrentRefBlockParams().catch(() => null))?.timestamp) break; // the first block that isn't given
      if (failure || node.exitCode !== null || Date.now() > until) throw failure ?? new Error(`java-tron makes no blocks on ports ${port} and ${port + 1}. The end of its log:\n${await readFile(join(dir, 'logs', 'tron.log'), 'utf8').then((s) => s.slice(-3_000), () => 'none')}`);
    }
    const deploy = await tron.transactionBuilder.createSmartContract({ abi: token.abi, bytecode: token.bytecode, feeLimit: 1e9, parameters: ['Tether USD (local test)', 'USDT', 6] }, rich.address);
    local.usdt = tron.address.fromHex((await send(deploy)).contract_address);
    return local;
  } catch (e) {
    await stop();
    throw e;
  }
}
