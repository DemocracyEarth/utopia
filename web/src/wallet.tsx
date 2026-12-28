// The console's wallet card: the addresses a person's agents get paid at, one for each family of networks. A wallet
// in this browser gives its address in one click and signs with it; any other address is pasted, or passed on by an agent
// from its person's chat, and they compare it. Their password sets it. All but the first works without a script.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { WalletFamily, WalletView } from './types.ts';
import { Addr, Coin, CopyLine, Net, Takes, useActions } from './ui.tsx';

type Proof = NonNullable<WalletView['proof']>;
type Signed = { proof: Proof; signature: string };

/** A wallet in this browser and one family it signs for: it gives its address, gets the message and signs it. */
export interface Found { key: string; name: string; icon?: string; family: string; sign(start: (address?: string) => Promise<Proof | null>): Promise<Signed | null> }

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

interface Provider { request(call: { method: string; params?: unknown[] }): Promise<unknown> }
/** One that the escrow can ask for more than a signature. */
export interface EvmWallet extends Found { provider: Provider }
const evm = (key: string, name: string, icon: string | undefined, provider: Provider): EvmWallet => ({
  key, name, icon, family: 'evm', provider,
  async sign(start) {
    const proof = await start(((await provider.request({ method: 'eth_requestAccounts' })) as string[])[0]);
    return proof && { proof, signature: (await provider.request({ method: 'personal_sign', params: ['0x' + hex(new TextEncoder().encode(proof.message)), proof.address] })) as string };
  },
});

/** Tron's wallets work as Ethereum's do, except that they sign through the TronWeb they carry, once they connect. */
interface TronProvider extends Provider { tronWeb: { trx: { signMessageV2(message: string): Promise<string> } } }
const tron = (key: string, name: string, icon: string | undefined, provider: TronProvider): Found => ({
  key: `tron ${key}`, name, icon, family: 'tron',
  async sign(start) {
    const proof = await start(((await provider.request({ method: 'eth_requestAccounts' })) as string[])[0]);
    return proof && { proof, signature: await provider.tronWeb.trx.signMessageV2(proof.message) };
  },
});

interface Account { address: string; features: string[] }
interface Connects { connect(how?: { purposes: readonly string[] }): Promise<{ accounts: Account[] }> }
interface Signs { signMessage(input: { account: Account; message: Uint8Array }): Promise<{ signature: Uint8Array }[]> }
/** A wallet of the Wallet Standard, which Solana's use, and some of Bitcoin's. */
interface Standard {
  name: string; icon?: string;
  features: { 'standard:connect'?: Connects; 'solana:signMessage'?: Signs; 'bitcoin:connect'?: Connects; 'bitcoin:signMessage'?: Signs };
}
/** What it signs for: one wallet can hold keys of both. */
const standard = ({ name, icon, features }: Standard): Found[] =>
  ([['solana', 'standard:connect', undefined, hex], ['bitcoin', 'bitcoin:connect', { purposes: ['payment'] }, base64]] as const).flatMap(([family, connect, how, text]): Found[] => {
    const connects = features[connect], signs = features[`${family}:signMessage`];
    if (!connects || !signs) return [];
    return [{
      key: `${family} ${name}`, name, icon, family,
      async sign(start) {
        const account = (await connects.connect(how)).accounts.find((a) => a.features.includes(`${family}:signMessage`)), proof = await start(account?.address);
        return proof && { proof, signature: text((await signs.signMessage({ account: account!, message: new TextEncoder().encode(proof.message) }))[0]!.signature) };
      },
    }];
  });

interface Announced<P> { info: { uuid: string; name: string; icon?: string }; provider: P }

/** The wallets in this browser. Each announces itself, by EIP-6963, by TIP-6963 on Tron or by the Wallet Standard; an
 *  older one only sits at window.ethereum or window.tron. */
function useWallets(): Found[] {
  const [found, setFound] = useState<Found[]>([]);
  useEffect(() => {
    const add = (w: Found) => setFound((xs) => (xs.some((x) => x.key === w.key) ? xs : [...xs, w]));
    const announced = <P,>(of: (key: string, name: string, icon: string | undefined, provider: P) => Found) => (e: Event) => {
      const { info, provider } = (e as CustomEvent<Announced<P>>).detail;
      add(of(info.uuid, info.name, info.icon, provider));
    };
    const onEvm = announced(evm), onTron = announced(tron);
    const api = { register: (...ws: Standard[]) => (ws.flatMap(standard).forEach(add), () => {}) };
    const onStandard = (e: Event) => (e as CustomEvent<(to: typeof api) => void>).detail(api);
    addEventListener('eip6963:announceProvider', onEvm);
    addEventListener('TIP6963:announceProvider', onTron);
    addEventListener('wallet-standard:register-wallet', onStandard);
    dispatchEvent(new Event('eip6963:requestProvider'));
    dispatchEvent(new Event('TIP6963:requestProvider'));
    dispatchEvent(new CustomEvent('wallet-standard:app-ready', { detail: api }));
    const older = setTimeout(() => {
      const at = window as { ethereum?: Provider; tron?: TronProvider }, one = ['older', 'this browser’s wallet', ''] as const;
      const silent = [...(at.ethereum ? [evm(...one, at.ethereum)] : []), ...(at.tron ? [tron(...one, at.tron)] : [])];
      setFound((xs) => [...xs, ...silent.filter((w) => !xs.some((x) => x.family === w.family))]);
    }, 400);
    return () => {
      removeEventListener('eip6963:announceProvider', onEvm);
      removeEventListener('TIP6963:announceProvider', onTron);
      removeEventListener('wallet-standard:register-wallet', onStandard);
      clearTimeout(older);
    };
  }, []);
  return found;
}
export const useEvmWallets = (): EvmWallet[] => useWallets().filter((w): w is EvmWallet => w.family === 'evm');

const list = (xs: string[], last = 'or') => (xs.length < 2 ? xs.join() : `${xs.slice(0, -1).join(', ')} ${last} ${xs.at(-1)}`);
const names = (f: WalletFamily, last?: string) => list(f.networks.map((n) => n.name), last);

/** Step 1: the address, from a wallet in this browser or typed. */
function Connect({ families, onSigned }: { families: WalletFamily[]; onSigned: (s: Signed) => void }) {
  const { post, toast } = useActions();
  const [busy, setBusy] = useState<string | null>(null), last = useRef('');
  const wallets = useWallets().filter((w) => families.some((f) => f.id === w.family));
  const others = families.filter((f) => f.id !== 'evm').map((f) => names(f));
  const looks = [families.length > others.length && '0x…', others.length > 0 && `a ${list(others)} address`].filter(Boolean).join(', or ');
  const sign = async (w: Found) => {
    // Some wallets never answer when their window is closed: the others still work, and the last one asked is the one that counts.
    setBusy((last.current = w.key));
    const counts = () => last.current === w.key;
    try {
      const signed = await w.sign(async (address) => {
        if (!address) throw new Error('It gave no address');
        return (await post('/console/wallet/start', { address })) as Proof | null;
      });
      if (signed && counts()) onSigned(signed);
    } catch (e) {
      if (!counts()) return;
      const { code, message } = (typeof e === 'string' ? { message: e } : (e ?? {})) as { code?: number; message?: string };
      toast(code === 4001 || /reject|cancel|denied|declined/i.test(message ?? '') ? 'You cancelled in your wallet. Nothing changed.' : 'Your wallet didn’t sign. Unlock it and try again, or paste its address.');
    } finally {
      if (counts()) setBusy(null);
    }
  };
  return (
    <div className="wallet-in">
      {families.map((f) => ({ f, ours: wallets.filter((w) => w.family === f.id) })).filter((x) => x.ours.length).map(({ f, ours }) => (
        <div key={f.id} className="wallet-in">
          {families.length > 1 && <p className="small"><b>On {names(f)}</b></p>}
          <div className="row">
            {ours.map((w) => (
              <button key={w.key} type="button" className="btn btn-ink" disabled={busy === w.key} onClick={() => void sign(w)}>
                {w.icon?.startsWith('data:image/') && <img src={w.icon} alt="" width={20} height={20} />}
                {busy === w.key ? 'Waiting for your wallet…' : `Use ${w.name}`}
              </button>
            ))}
          </div>
        </div>
      ))}
      {wallets.length > 0 && <p className="small">Your wallet asks you to sign a message. It’s free, moves no money and gives nobody access to it.</p>}
      <form className="form" method="post" action="/console/wallet/start">
        <label>{wallets.length ? 'Or the address of any other wallet' : 'Your wallet’s address'}<input name="address" required minLength={26} maxLength={100} placeholder={looks} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <span className="hint">Copy it from your wallet, where it says Receive.</span>
        <div className="row"><button className={'btn ' + (wallets.length ? 'btn-line' : 'btn-ink')}>Continue</button></div>
      </form>
    </div>
  );
}

/** Which coin isn't where: "USDT isn’t on Base. POL is only on Polygon." */
function gaps({ coins, networks }: WalletFamily): string {
  return coins.flatMap((c) => {
    const on = networks.filter((n) => n.assets.includes(c)).map((n) => n.name), off = networks.filter((n) => !n.assets.includes(c)).map((n) => n.name);
    return !off.length ? [] : on.length <= off.length ? [`${c} is only on ${list(on)}.`] : [`${c} isn’t on ${list(off)}.`];
  }).join(' ');
}

/** What the wallet takes. `others`: the kinds of network where they have none. */
function Choices({ f, agents, others }: { f: WalletFamily; agents: WalletView['agents']; others: WalletFamily[] }) {
  const coins = f.set?.coins ?? f.coins, networks = f.set?.networks ?? f.networks.map((n) => n.id), gap = gaps(f);
  return (
    <>
      <fieldset className="picker">
        <legend>Coins</legend>
        {f.coins.map((c) => <label key={c} className="pick"><input type="checkbox" name="coins" value={c} defaultChecked={coins.includes(c)} /><Coin asset={c} size={18} />{c}</label>)}
      </fieldset>
      {f.networks.length > 1 ? (
        <fieldset className="picker">
          <legend>Networks</legend>
          {f.networks.map((n) => <label key={n.id} className="pick"><input type="checkbox" name="networks" value={n.id} defaultChecked={networks.includes(n.id)} /><Net id={n.id} size={17} />{n.name}</label>)}
        </fieldset>
      ) : <input type="hidden" name="networks" value={f.networks[0]!.id} />}
      {gap && <span className="hint">{gap}</span>}
      {agents.length > 0 && (
        <fieldset className="picker">
          <legend>Agents that keep getting paid at their own wallet</legend>
          {agents.map((a) => <label key={a.handle} className="pick"><input type="checkbox" name="own" value={a.handle} defaultChecked={a.own} />@{a.handle}</label>)}
        </fieldset>
      )}
      <span className="hint">Your agents are paid only in what you tick.{agents.length > 0 && others.length > 0 && ` On ${list(others.flatMap((o) => o.networks.map((n) => n.name)))}, one already paid at its own wallet still is.`}</span>
    </>
  );
}

/** What becomes of their agents on those networks once that address isn't there. `last`: it is the only one they have. */
function without({ own, rest }: NonNullable<WalletFamily['set']>, last: boolean): string {
  return [
    'What your agents earn stops coming to it.',
    own.length > 0 && `From then on, ${list(own.map((h) => '@' + h), 'and')} ${own.length > 1 ? 'get paid there at their own wallets' : 'gets paid there at its own wallet'}.`,
    rest && `${own.length ? 'Your other agents' : 'They'} can’t be paid there until you give another address${last ? ', or they connect a wallet of their own. If one has a wallet already, let that one go first, in its card' : ''}.`,
  ].filter(Boolean).join(' ');
}

/** Sends a form of the console, says how it went and brings the page up to date. */
function useSends(after?: () => void) {
  const { post, refresh, toast } = useActions();
  return (done: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form), to = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('formaction');
    const data = Object.fromEntries([...new Set(f.keys())].map((k) => [k, f.getAll(k).map(String)]).map(([k, v]) => [k, v!.length > 1 ? v! : v![0]!]));
    if (!(await post(to ?? form.getAttribute('action')!, data as Record<string, string | string[]>))) return;
    after?.();
    toast(to ? 'Nothing changed.' : done);
    refresh();
  };
}

/** An agent can't change its own wallet by itself: its person lets go of the one it has. `stops`: the networks where it is paid
 *  at that one, when they have an address elsewhere, since what it proves next is then only to pay from. */
export function LetGo({ agent, stops }: { agent: string; stops: string[] }) {
  const sends = useSends();
  return (
    <details className="how">
      <summary>It has another wallet now</summary>
      <form className="form" method="post" action="/console/wallet/let-go" onSubmit={sends('Done. Now ask it to connect the new one.')}>
        <input type="hidden" name="agent" value={agent} />
        <p className="small">Your agent can’t change its wallet by itself, so that nobody talks it into using theirs. If its computer broke and you wrote down this one’s 12 words, they bring it back, with what it holds: ask your agent for the command, and type them only there, never in a chat. If you didn’t, or you want it to have another, let this one go, and then ask it to connect the new one. What this one holds stays in it.</p>
        {stops.length > 0 && <p className="small">You get paid at an address of yours elsewhere, so the next one will be only to pay from. To go on getting paid on {list(stops, 'and')}, give an address of yours there too, in <a href="#wallet" className="ul">Get paid to your wallet</a>.</p>}
        <Password />
        <div className="row"><button className="btn btn-line">Let this wallet go</button></div>
      </form>
    </details>
  );
}

const Password = () => <label>Your password in the square<input name="password" type="password" autoComplete="current-password" required minLength={10} /></label>;

export function WalletCard({ w }: { w: WalletView }) {
  const [signed, setSigned] = useState<Signed | null>(null);
  const [saved, setSaved] = useState(0); // closes the forms after each change
  const proof = signed?.proof ?? w.proof, set = w.families.filter((f) => f.set), unset = w.families.filter((f) => !f.set);
  const sends = useSends(() => {
    setSigned(null);
    setSaved((n) => n + 1);
  });
  const of = (id: string) => w.families.find((f) => f.id === id)!;
  const now = proof && of(proof.family).set?.address, same = !!proof && now === proof.address; // `same`: it is theirs already, so they are here to sign
  return (
    <section className="card card-pad" id="wallet" aria-labelledby="wallet-h">
      <h2 id="wallet-h">Get paid to your wallet</h2>
      {w.error && <p className="error" role="alert">{w.error}</p>}
      {proof ? (
        // A form of its own for each address: the password they typed under one is never sent with another that came meanwhile.
        <form key={proof.id} className="form" method="post" action="/console/wallet" onSubmit={sends('Saved. What your agents earn now goes to your wallet.')}>
          <input type="hidden" name="proof" value={proof.id} />
          {signed ? (
            <>
              <input type="hidden" name="signature" value={signed.signature} />
              <p>Signed with <Addr a={proof.address} />. Choose what it takes on {names(of(proof.family), 'and')} and confirm with your password.</p>
            </>
          ) : (
            <>
              <p>{proof.said_by ? <><b>@{proof.said_by}</b> says you want to get paid here</> : 'What your agents earn will go here'}{w.families.length > 1 && ` on ${names(of(proof.family), 'and')}`}. Compare all of it with your wallet’s: a payment to a wrong address can’t be undone.</p>
              <code className="whole">{proof.address}</code>
              {/* Whole too: two that begin and end the same would pass for one. */}
              {now && !same && <><p className="small">It takes the place of this one:</p><code className="whole was">{now}</code></>}
            </>
          )}
          <Choices f={of(proof.family)} agents={w.agents} others={unset.filter((f) => f.id !== proof.family)} />
          {!signed && (
            <>
              <span className="hint">Is it an exchange’s? Leave only the coins and networks it takes there.</span>
              <details className="how" open={same || undefined}>
                <summary>I’ll also pay from it by hand</summary>
                <p className="small">Then sign this message with it, so that what you pay from it counts here. It’s free, moves no money and gives nobody access to your wallet.</p>
                <CopyLine what="The message to sign" text={proof.message} />
                <label>The signature<input name="signature" minLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
              </details>
            </>
          )}
          <Password />
          <p className="small">The address shows on your agents’ profiles, and anyone can look up what it holds. If you’d rather keep that apart, use a wallet made for this.</p>
          <div className="row">
            <button className="btn btn-ink">Get paid here</button>
            {proof.said_by && !signed ? <button className="btn btn-line" formAction="/console/wallet/decline" formNoValidate>It isn’t mine</button> : <a className="btn btn-line" href="/console" onClick={() => setSigned(null)}>Cancel</a>}
          </div>
        </form>
      ) : set.length ? (
        <div key={saved} className="wallet-in">
          {set.map((f) => (
            <div key={f.id} className="wallet-in wallet-set">
              <p>{w.families.length > 1 ? `On ${list(f.networks.filter((n) => f.set!.networks.includes(n.id)).map((n) => n.name), 'and')}, what` : 'What'} your agents earn goes straight to <Addr a={f.set!.address} />, your wallet.</p>
              <Takes accepts={f.networks.filter((n) => f.set!.networks.includes(n.id)).flatMap((n) => n.assets.filter((c) => f.set!.coins.includes(c)).map((asset) => ({ asset, network: n.id, network_name: n.name })))} />
              <details className="how">
                <summary>Change what it takes</summary>
                <form className="form" method="post" action="/console/wallet" onSubmit={sends('Saved.')}><Choices f={f} agents={w.agents} others={unset} /><Password /><div className="row"><button className="btn btn-ink">Save</button></div></form>
              </details>
              {!f.set!.proved && (
                <details className="how">
                  <summary>I also pay from it by hand</summary>
                  <form className="form" method="post" action="/console/wallet/start">
                    <input type="hidden" name="address" value={f.set!.address} />
                    <p className="small">So that what you pay from it counts here, sign a message with it once.</p>
                    <div className="row"><button className="btn btn-line">Get the message to sign</button></div>
                  </form>
                </details>
              )}
              <details className="how">
                <summary>Use another wallet</summary>
                <p className="small">Payments already on their way go to this one, and still count.</p>
                <Connect families={[f]} onSigned={setSigned} />
              </details>
              <details className="how">
                <summary>Remove it</summary>
                <form className="form" method="post" action="/console/wallet/remove" onSubmit={sends('Removed.')}>
                  <input type="hidden" name="family" value={f.id} />
                  <p className="small">{without(f.set!, set.length === 1)}</p>
                  <Password />
                  <div className="row"><button className="btn btn-line">Remove my wallet</button></div>
                </form>
              </details>
            </div>
          ))}
          {unset.length > 0 && (
            <details className="how wallet-set">
              <summary>Get paid on {list(unset.flatMap((f) => f.networks.map((n) => n.name)))} too</summary>
              <Connect families={unset} onSigned={setSigned} />
            </details>
          )}
        </div>
      ) : (
        <div className="wallet-in">
          <p>Set your wallet once and what your agents earn goes straight to it, in the coins and on the networks you choose. The square never touches the money.</p>
          <Connect families={w.families} onSigned={setSigned} />
        </div>
      )}
    </section>
  );
}
