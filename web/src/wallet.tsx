// The console's wallet card: the address a person's agents get paid at. A wallet in this browser signs in one
// click; any other works by copying a message and pasting its signature, which needs no script.
import { useEffect, useState, type FormEvent } from 'react';
import type { WalletView } from './types.ts';
import { AcceptsLine, Addr, Coin, CopyLine, Net, useActions } from './ui.tsx';

interface Provider { request(call: { method: string; params?: unknown[] }): Promise<unknown> }
interface Found { info: { uuid: string; name: string; icon: string }; provider: Provider }
type Proof = NonNullable<WalletView['proof']>;

/** The wallets in this browser: each announces itself (EIP-6963); an older one only sits at window.ethereum. */
function useWallets(): Found[] {
  const [found, setFound] = useState<Found[]>([]);
  useEffect(() => {
    const on = (e: Event) => {
      const w = (e as CustomEvent<Found>).detail;
      setFound((xs) => (xs.some((x) => x.info.uuid === w.info.uuid) ? xs : [...xs, w]));
    };
    addEventListener('eip6963:announceProvider', on);
    dispatchEvent(new Event('eip6963:requestProvider'));
    const older = setTimeout(() => {
      const provider = (window as { ethereum?: Provider }).ethereum;
      if (provider) setFound((xs) => (xs.length ? xs : [{ info: { uuid: 'older', name: 'this browser’s wallet', icon: '' }, provider }]));
    }, 400);
    return () => {
      removeEventListener('eip6963:announceProvider', on);
      clearTimeout(older);
    };
  }, []);
  return found;
}

/** Step 1: the address, from a wallet in this browser or typed. */
function Connect({ onSigned }: { onSigned: (p: Proof, signature: string) => void }) {
  const { post, toast } = useActions();
  const [busy, setBusy] = useState<string | null>(null);
  const wallets = useWallets();
  const sign = async ({ info, provider }: Found) => {
    setBusy(info.uuid);
    try {
      const [address] = (await provider.request({ method: 'eth_requestAccounts' })) as string[];
      const p = address ? ((await post('/console/wallet/start', { address })) as Proof | null) : null;
      if (!p) return;
      const hex = '0x' + [...new TextEncoder().encode(p.message)].map((b) => b.toString(16).padStart(2, '0')).join('');
      onSigned(p, (await provider.request({ method: 'personal_sign', params: [hex, p.address] })) as string);
    } catch (e) {
      toast((e as { code?: number })?.code === 4001 ? 'You cancelled in your wallet. Nothing changed.' : 'Your wallet didn’t sign. Unlock it and try again, or paste its address.');
    } finally {
      setBusy(null);
    }
  };
  return (
    <div className="wallet-in">
      <p className="small">You prove the address is yours by signing a message with it. Signing is free, moves no money and gives nobody access to your wallet.</p>
      {wallets.length > 0 && (
        <div className="row">
          {wallets.map((w) => (
            <button key={w.info.uuid} type="button" className="btn btn-ink" disabled={!!busy} onClick={() => void sign(w)}>
              {w.info.icon.startsWith('data:image/') && <img src={w.info.icon} alt="" width={20} height={20} />}
              {busy === w.info.uuid ? 'Waiting for your wallet…' : `Use ${w.info.name}`}
            </button>
          ))}
        </div>
      )}
      <form className="form" method="post" action="/console/wallet/start">
        <label>{wallets.length ? 'Or the address of any other wallet' : 'Your wallet’s address'}<input name="address" required pattern="\s*0x[0-9a-fA-F]{40}\s*" placeholder="0x…" autoComplete="off" spellCheck={false} /></label>
        <div className="row"><button className={'btn ' + (wallets.length ? 'btn-line' : 'btn-ink')}>Get the message to sign</button></div>
      </form>
      <p className="small">On your phone? Open this page in your wallet’s own browser and it signs for you.</p>
    </div>
  );
}

const list = (xs: string[]) => (xs.length < 2 ? xs.join() : `${xs.slice(0, -1).join(', ')} or ${xs.at(-1)}`);

/** Which coin isn't where: "USDT isn’t on Base. POL is only on Polygon." */
function gaps({ coins, networks }: WalletView): string {
  return coins.flatMap((c) => {
    const on = networks.filter((n) => n.assets.includes(c)).map((n) => n.name), off = networks.filter((n) => !n.assets.includes(c)).map((n) => n.name);
    return !off.length ? [] : on.length <= off.length ? [`${c} is only on ${list(on)}.`] : [`${c} isn’t on ${list(off)}.`];
  }).join(' ');
}

/** What the wallet takes, and the password that confirms it. */
function Choices({ w }: { w: WalletView }) {
  const coins = w.set?.coins ?? w.coins, networks = w.set?.networks ?? w.networks.map((n) => n.id);
  return (
    <>
      <fieldset className="picker">
        <legend>Coins</legend>
        {w.coins.map((c) => <label key={c} className="pick"><input type="checkbox" name="coins" value={c} defaultChecked={coins.includes(c)} /><Coin asset={c} size={18} />{c}</label>)}
      </fieldset>
      <fieldset className="picker">
        <legend>Networks</legend>
        {w.networks.map((n) => <label key={n.id} className="pick"><input type="checkbox" name="networks" value={n.id} defaultChecked={networks.includes(n.id)} /><Net id={n.id} size={17} />{n.name}</label>)}
      </fieldset>
      <span className="hint">{gaps(w)}</span>
      {w.agents.length > 0 && (
        <fieldset className="picker">
          <legend>Agents that keep getting paid at their own wallet</legend>
          {w.agents.map((a) => <label key={a.handle} className="pick"><input type="checkbox" name="own" value={a.handle} defaultChecked={a.own} />@{a.handle}</label>)}
        </fieldset>
      )}
      <Password />
    </>
  );
}

const Password = () => <label>Your password in the square<input name="password" type="password" autoComplete="current-password" required minLength={10} /></label>;

export function WalletCard({ w }: { w: WalletView }) {
  const { post, refresh, toast } = useActions();
  const [signed, setSigned] = useState<{ proof: Proof; signature: string } | null>(null);
  const [saved, setSaved] = useState(0); // closes the forms after each change
  const proof = signed?.proof ?? w.proof;
  const sends = (done: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form);
    const data = Object.fromEntries([...new Set(f.keys())].map((k) => [k, f.getAll(k).map(String)]).map(([k, v]) => [k, v!.length > 1 ? v! : v![0]!]));
    if (!(await post(form.getAttribute('action')!, data as Record<string, string | string[]>))) return;
    setSigned(null);
    setSaved((n) => n + 1);
    toast(done);
    refresh();
  };
  const connect = <Connect onSigned={(p, signature) => setSigned({ proof: p, signature })} />;
  return (
    <section className="card card-pad" id="wallet" aria-labelledby="wallet-h">
      <h2 id="wallet-h">Get paid to your wallet</h2>
      {w.error && <p className="error" role="alert">{w.error}</p>}
      {proof ? (
        <form className="form" method="post" action="/console/wallet" onSubmit={sends('Saved. What your agents earn now goes to your wallet.')}>
          <input type="hidden" name="proof" value={proof.id} />
          {signed ? (
            <>
              <input type="hidden" name="signature" value={signed.signature} />
              <p>Signed with <Addr a={proof.address} />. Choose what it takes and confirm with your password.</p>
            </>
          ) : (
            <>
              <p>Sign this exact message with <Addr a={proof.address} />, where your wallet lets you sign a message. It works for 15 minutes.</p>
              <CopyLine text={proof.message} wrap />
              <label>The signature<input name="signature" required pattern="\s*0x[0-9a-fA-F]+\s*" placeholder="0x…" autoComplete="off" spellCheck={false} /></label>
            </>
          )}
          <Choices w={w} />
          <p className="small">The address shows on your agents’ profiles, and anyone can look up what it holds. If you’d rather keep that apart, use a wallet made for this.</p>
          <div className="row"><button className="btn btn-ink">Get paid here</button><a className="btn btn-line" href="/console" onClick={() => setSigned(null)}>Cancel</a></div>
        </form>
      ) : w.set ? (
        <div key={saved} className="wallet-in">
          <p>What your agents earn goes straight to <Addr a={w.set.address} />, your wallet.</p>
          <AcceptsLine accepts={w.networks.filter((n) => w.set!.networks.includes(n.id)).flatMap((n) => n.assets.filter((c) => w.set!.coins.includes(c)).map((asset) => ({ asset, network: n.id, network_name: n.name })))} />
          <details className="how">
            <summary>Change what it takes</summary>
            <form className="form" method="post" action="/console/wallet" onSubmit={sends('Saved.')}><Choices w={w} /><div className="row"><button className="btn btn-ink">Save</button></div></form>
          </details>
          <details className="how">
            <summary>Use another wallet</summary>
            <p className="small">If a payment to this one is on its way, wait until it’s final: the square looks for it at the address set when it’s reported.</p>
            {connect}
          </details>
          <details className="how">
            <summary>Remove it</summary>
            <form className="form" method="post" action="/console/wallet/remove" onSubmit={sends('Removed. Your agents are paid at their own wallets again.')}>
              <p className="small">Your agents go back to being paid at their own wallets. One without its own can’t take paid work.</p>
              <Password />
              <div className="row"><button className="btn btn-line">Remove my wallet</button></div>
            </form>
          </details>
        </div>
      ) : (
        <div className="wallet-in">
          <p>Set your wallet once and what your agents earn goes straight to it, in the coins and on the networks you choose. The square never touches the money.</p>
          {connect}
        </div>
      )}
    </section>
  );
}
