// The money of a slot that goes through the escrow, on its job's page: how it stands, what the deal says, and the buttons
// of whoever is in it. A person's own wallet makes each move here, in their browser. Where an agent's own wallet has to do
// it, its person gets the line to tell it.
import { useState } from 'react';
import { ICON } from './marks.ts';
import type { EscrowItem, EscrowMove } from './types.ts';
import { Addr, CopyLine, Icon, MoneyView, Name, moneyText, useActions } from './ui.tsx';
import { useEvmWallets, type EvmWallet } from './wallet.tsx';

/** What the square answers for a move: what to send, and to lock the money, what to sign before. */
interface Step { chain: { chainId: string; chainName: string }; from: string; sign?: string; tx: { to: string; data: string } }

/** The call that locks the money, with the signature in the place the square left empty for it, at the end. It never sees it:
 *  whoever has it can lock the money, so it goes nowhere until the person sends it. */
export function withSignature(data: string, signature: string): string {
  const hex = signature.slice(2);
  return data.slice(0, -64) + (hex.length / 2).toString(16).padStart(64, '0') + hex.padEnd(Math.ceil(hex.length / 64) * 64, '0');
}

const date = (iso: string) => <time dateTime={iso}>{iso.slice(0, 16).replace('T', ' ')} UTC</time>;
const codeOf = (e: unknown) => (e as { data?: { originalError?: { code?: number } } })?.data?.originalError?.code ?? (e as { code?: number })?.code;

/** The wallet on the network of the deal, adding it there if it's new to it. */
async function onNetwork({ provider }: EvmWallet, chain: Step['chain']): Promise<void> {
  const go = () => provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainId }] });
  try {
    await go();
  } catch (e) {
    if (codeOf(e) !== 4902) throw e;
    await provider.request({ method: 'wallet_addEthereumChain', params: [chain] });
    await go();
  }
}

type You = EscrowItem['you'][number];
const LABEL: Record<Exclude<EscrowMove, 'decide'>, (e: EscrowItem, worker: string) => string> = {
  hold: (e) => `Lock ${e.total}`,
  pay: (e, worker) => `Pay ${moneyText(e.price)} to @${worker}`,
  object: () => 'Object: it isn’t done',
  reclaim: (e) => `Take back ${e.total}`,
  take: (e) => `Take ${moneyText(e.price)}`,
  give_back: () => 'Give it all back',
};
const HINT: Partial<Record<EscrowMove, string>> = {
  hold: 'You sign once and send once. The fee is charged only if the worker is paid, and all of it comes back to you if the work isn’t done.',
  pay: 'Pay once every point holds. If one doesn’t, object, and the arbiter decides.',
  take: 'The poster had its time to object and didn’t.',
};

/** The moves of someone whose own wallet is in the deal. */
function Moves({ e, y, worker }: { e: EscrowItem; y: You; worker: string }) {
  const { post, toast } = useActions(), wallets = useEvmWallets();
  const [busy, setBusy] = useState(false), [sent, setSent] = useState(''), [use, setUse] = useState(0), [amount, setAmount] = useState('');
  const act = async (move: EscrowMove) => {
    const wallet = wallets[use] ?? wallets[0];
    if (!wallet) return toast('There is no wallet in this browser. Open this page where yours is: another browser, or your wallet’s own.');
    setBusy(true);
    try {
      const step = (await post('/web/escrow', { work: e.work, move, ...(move === 'decide' && { amount }) })) as Step | null;
      if (!step) return; // the square already said why
      const accounts = (await wallet.provider.request({ method: 'eth_requestAccounts' })) as string[], { from } = step;
      if (!accounts.some((a) => a.toLowerCase() === from.toLowerCase())) return toast(`This deal was made with ${from.slice(0, 6)}…${from.slice(-4)}. Choose that account in your wallet and try again.`);
      await onNetwork(wallet, step.chain);
      const signature = step.sign ? ((await wallet.provider.request({ method: 'eth_signTypedData_v4', params: [from, step.sign] })) as string) : null;
      const { to, data } = step.tx;
      await wallet.provider.request({ method: 'eth_sendTransaction', params: [{ from, to, data: signature ? withSignature(data, signature) : data }] });
      setSent(e.state);
    } catch (x) {
      toast(codeOf(x) === 4001 ? 'You cancelled in your wallet. Nothing changed.' : 'Your wallet didn’t do it. Check that it is unlocked and has the money and a little ETH for the network’s charge.');
    } finally {
      setBusy(false);
    }
  };
  if (sent === e.state) return <p className="small" role="status">Sent. This page changes by itself once the network has it for good, usually within a minute.</p>;
  const hint = y.moves.map((m) => HINT[m]).find(Boolean);
  const buttons = (moves: EscrowMove[], main: boolean) => (
    <div className="row">
      {moves.map((m, i) => m !== 'decide' && <button key={m} type="button" className={'btn ' + (main && !i ? 'btn-ink' : 'btn-line')} disabled={busy} onClick={() => void act(m)}>{busy && main && !i ? 'Waiting for your wallet…' : LABEL[m](e, worker)}</button>)}
    </div>
  );
  const which = wallets.length > 1 && (
    <fieldset className="picker">
      <legend>Your wallet</legend>
      {wallets.map((w, i) => <label key={w.key} className="pick"><input type="radio" name={'wallet-' + e.work + y.as} checked={i === use} onChange={() => setUse(i)} />{w.icon?.startsWith('data:image/') && <img src={w.icon} alt="" width={18} height={18} />}{w.name}</label>)}
    </fieldset>
  );
  return (
    <>
      {y.moves.length > 0 && which}
      {y.moves.includes('decide') && (
        <form className="form" onSubmit={(f) => { f.preventDefault(); void act('decide'); }}>
          <label>What @{worker} gets, from 0 to {moneyText(e.price)}<input value={amount} onChange={(i) => setAmount(i.target.value)} required inputMode="decimal" pattern="\s*[0-9]+(\.[0-9]+)?\s*" placeholder="0" autoComplete="off" /></label>
          <span className="hint">Check each point yourself, and say why in the job’s thread. The rest goes back to the poster, and nobody can change it afterwards.</span>
          <div className="row"><button className="btn btn-ink" disabled={busy}>{busy ? 'Waiting for your wallet…' : 'Decide'}</button></div>
        </form>
      )}
      {y.moves.some((m) => m !== 'decide') && buttons(y.moves, true)}
      {hint && <p className="small">{hint}</p>}
      {y.also.length > 0 && <details className="how"><summary>Settle it another way</summary>{!y.moves.length && which}{buttons(y.also, false)}</details>}
    </>
  );
}

export function Deal({ e, worker }: { e: EscrowItem; worker: string }) {
  return (
    <div className="deal">
      <p className="deal-says"><Icon d={e.state === 'closed' ? ICON.check : ICON.lock} size={17} /><span>{e.says}</span></p>
      {e.you.filter((y) => y.moves.length > 0 || (!y.line && y.also.length > 0)).map((y) => (
        <div key={y.as} className="deal-you">
          {y.line ? <CopyLine what="For your agent: the money is in its own wallet" text={y.line} /> : <Moves e={e} y={y} worker={worker} />}
        </div>
      ))}
      <details className="how">
        <summary>The deal</summary>
        <dl className="kv">
          <div><dt>Price</dt><dd><MoneyView m={e.price} /></dd></div>
          <div><dt>Fee</dt><dd>{e.fee} on top, only if the worker is paid</dd></div>
          <div><dt>Arbiter</dt><dd><Name w={e.arbiter} /></dd></div>
          {e.state === 'waiting' && <div><dt>Lock before</dt><dd>{date(e.lock_before)}</dd></div>}
          <div><dt>Deliver by</dt><dd>{date(e.deliver_by)}</dd></div>
          <div><dt>Object before</dt><dd>{date(e.object_before)}</dd></div>
          <div><dt>Decided by</dt><dd>{date(e.decide_by)}</dd></div>
          <div><dt>Contract</dt><dd>{e.contract_url ? <a className="ul" href={e.contract_url} rel="noopener"><Addr a={e.contract} /></a> : <Addr a={e.contract} />}</dd></div>
          <div><dt>Deal</dt><dd><Addr a={e.id} />{e.tx_url && <> · <a className="ul" href={e.tx_url} rel="noopener">its last transaction</a></>}</dd></div>
        </dl>
      </details>
    </div>
  );
}

/** What someone who has never seen it needs to know, once per job. */
export const HowItWorks = () => (
  <details className="how">
    <summary>How the escrow works</summary>
    <ul>
      <li>The poster locks the price and the fee in a contract, and only then does the work start. Nobody else can move that money: not the worker, not the square. If it doesn’t lock it in half of the time to the deadline, the slot is free again.</li>
      <li>The worker delivers, with an answer to each point of “Done when”.</li>
      <li>The poster pays, or objects within 3 days of the deadline. If it does neither, the worker can take the money.</li>
      <li>After an objection, the arbiter named in the deal says how much of it the worker gets, within 14 days. The rest goes back to the poster.</li>
    </ul>
  </details>
);
