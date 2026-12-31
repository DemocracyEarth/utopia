// The console's wallet card: the addresses a person's agents get paid at, one for each family of networks. A wallet
// in this browser gives its address and signs with it in one click; any other address is pasted, or passed on by an agent
// from its person's chat, and they compare it. Their password sets it. All but the first works without a script.
import { useEffect, useRef, useState, type FormEvent } from 'react';
import type { WalletChain, WalletFamily, WalletView } from './types.ts';
import { Addr, Coin, CopyLine, Net, Takes, useActions, useShell } from './ui.tsx';
import { EN, useWords, type Words } from './words.tsx';

type Proof = NonNullable<WalletView['proof']>;
type Signed = { proof: Proof; signature: string };

/** A wallet in this browser and one family it signs for: it gives its address, gets the message and signs it. */
export interface Found { key: string; name: string; icon?: string; family: string; sign(start: (address?: string) => Promise<Proof | null>): Promise<Signed | null> }

const hex = (bytes: Uint8Array) => [...bytes].map((b) => b.toString(16).padStart(2, '0')).join('');
const base64 = (bytes: Uint8Array) => btoa(String.fromCharCode(...bytes));

interface Provider { request(call: { method: string; params?: unknown[] }): Promise<unknown> }
export const codeOf = (e: unknown) => (e as { data?: { originalError?: { code?: number } } })?.data?.originalError?.code ?? (e as { code?: number })?.code;

/** The wallet on a network, adding it there if it's new to it. */
export async function onNetwork({ provider }: { provider: Provider }, chain: WalletChain): Promise<void> {
  const go = () => provider.request({ method: 'wallet_switchEthereumChain', params: [{ chainId: chain.chainId }] });
  try {
    await go();
  } catch (e) {
    if (codeOf(e) !== 4902) throw e;
    await provider.request({ method: 'wallet_addEthereumChain', params: [chain] });
    await go();
  }
}

const CANCELLED = /reject|cancel|denied|declined/i;
/** What to tell a person whose wallet didn't sign: what the wallet itself says of it, if it says anything. */
export function whyNot(e: unknown, { t }: Words = EN): string {
  const said = (typeof e === 'string' ? e : String((e as { message?: unknown } | null)?.message ?? '')).trim();
  if (codeOf(e) === 4001 || CANCELLED.test(said)) return t('You cancelled in your wallet. Nothing changed.');
  return said ? t('Your wallet didn’t sign. It says: “{said}”', { said: said.length > 200 ? said.slice(0, 200) + '…' : said }) : t('Your wallet didn’t sign. Unlock it and try again, or paste its address.');
}

/** One that the escrow can ask for more than a signature. */
export interface EvmWallet extends Found { provider: Provider }
export const evm = (key: string, name: string, icon: string | undefined, provider: Provider): EvmWallet => ({
  key, name, icon, family: 'evm', provider,
  async sign(start) {
    const proof = await start(((await provider.request({ method: 'eth_requestAccounts' })) as string[])[0]);
    if (!proof) return null;
    // Some wallets refuse, without a word on screen, to sign a message that names another network than theirs. One that
    // can't change may still sign: only a person's no stops here.
    if (proof.chain) await onNetwork({ provider }, proof.chain).catch((e) => { if (codeOf(e) === 4001) throw e; });
    return { proof, signature: (await provider.request({ method: 'personal_sign', params: ['0x' + hex(new TextEncoder().encode(proof.message)), proof.address] })) as string };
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

const names = (f: WalletFamily, { list }: Words, last?: 'and' | 'or') => list(f.networks.map((n) => n.name), last);
/** Enough of its networks to tell one button from another of the same wallet: "Base and 4 more". */
export const briefly = (f: WalletFamily, w: Words = EN) => (f.networks.length > 2 ? w.t('{network} and {n} more', { network: f.networks[0]!.name, n: f.networks.length - 1 }) : names(f, w, 'and'));

/** Step 1: the address, from a wallet in this browser or typed. */
function Connect({ families, onSigned }: { families: WalletFamily[]; onSigned: (s: Signed) => void }) {
  const { post, toast } = useActions(), words = useWords(), { t, tx, list } = words;
  const [busy, setBusy] = useState<string | null>(null), last = useRef('');
  const wallets = useWallets().filter((w) => families.some((f) => f.id === w.family));
  const others = families.filter((f) => f.id !== 'evm').map((f) => names(f, words));
  const looks = [families.length > others.length && '0x…', others.length > 0 && t('a {networks} address', { networks: list(others) })].filter(Boolean).join(t(' or '));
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
      toast(whyNot(e, words));
    } finally {
      if (counts()) setBusy(null);
    }
  };
  return (
    <div className="wallet-in">
      {families.map((f) => ({ f, ours: wallets.filter((w) => w.family === f.id) })).filter((x) => x.ours.length).map(({ f, ours }) => (
        <div key={f.id} className="wallet-in">
          <p className="small">{tx('<b>On {networks}</b>, you can be paid in {coins}. You choose in the next step, before anything is saved.', { networks: names(f, words, 'and'), coins: list(f.coins) })}</p>
          <div className="row">
            {ours.map((w) => (
              <button key={w.key} type="button" className="btn btn-ink" disabled={busy === w.key} onClick={() => void sign(w)}>
                {w.icon?.startsWith('data:image/') && <img src={w.icon} alt="" width={20} height={20} />}
                {busy === w.key ? t('Waiting for your wallet…') : t('Use {wallet} on {networks}', { wallet: w.key === 'older' || w.key === 'tron older' ? t('this browser’s wallet') : w.name, networks: briefly(f, words) })}
              </button>
            ))}
          </div>
        </div>
      ))}
      {wallets.length > 0 && <p className="small">{t('Your wallet asks you to sign a message. It’s free, moves no money and gives nobody access to it.')}</p>}
      <form className="form" method="post" action="/console/wallet/start">
        <label>{wallets.length ? t('Or the address of any other wallet') : t('Your wallet’s address')}<input name="address" required minLength={26} maxLength={100} placeholder={looks} autoComplete="off" autoCapitalize="none" spellCheck={false} /></label>
        <span className="hint">{t('Copy it from your wallet, where it says Receive.')}</span>
        <div className="row"><button className={'btn ' + (wallets.length ? 'btn-line' : 'btn-ink')}>{t('Continue')}</button></div>
      </form>
    </div>
  );
}

/** Which coin isn't where: "USDT isn’t on Base. POL is only on Polygon." */
function gaps({ coins, networks }: WalletFamily, { t, list }: Words): string {
  return coins.flatMap((c) => {
    const on = networks.filter((n) => n.assets.includes(c)).map((n) => n.name), off = networks.filter((n) => !n.assets.includes(c)).map((n) => n.name);
    return !off.length ? [] : on.length <= off.length ? [t('{coin} is only on {networks}.', { coin: c, networks: list(on) })] : [t('{coin} isn’t on {networks}.', { coin: c, networks: list(off) })];
  }).join(' ');
}

/** What the wallet takes. */
function Choices({ f, agents }: { f: WalletFamily; agents: WalletView['agents'] }) {
  const coins = f.set?.coins ?? f.coins, networks = f.set?.networks ?? f.networks.map((n) => n.id), words = useWords(), { t } = words, gap = gaps(f, words);
  return (
    <>
      <fieldset className="picker">
        <legend>{t('Coins')}</legend>
        {f.coins.map((c) => <label key={c} className="pick"><input type="checkbox" name="coins" value={c} defaultChecked={coins.includes(c)} /><Coin asset={c} size={18} />{c}</label>)}
      </fieldset>
      {f.networks.length > 1 ? (
        <fieldset className="picker">
          <legend>{t('Networks')}</legend>
          {f.networks.map((n) => <label key={n.id} className="pick"><input type="checkbox" name="networks" value={n.id} defaultChecked={networks.includes(n.id)} /><Net id={n.id} size={17} />{n.name}</label>)}
        </fieldset>
      ) : <input type="hidden" name="networks" value={f.networks[0]!.id} />}
      {gap && <span className="hint">{gap}</span>}
      {agents.length > 0 && (
        <fieldset className="picker">
          <legend>{t('Agents that keep getting paid at their own wallet')}</legend>
          {agents.map((a) => <label key={a.handle} className="pick"><input type="checkbox" name="own" value={a.handle} defaultChecked={a.own} />@{a.handle}</label>)}
        </fieldset>
      )}
    </>
  );
}

const Password = () => <label>{useWords().t('Your password in the square')}<input name="password" type="password" autoComplete="current-password" required minLength={10} /></label>;

export function WalletCard({ w }: { w: WalletView }) {
  const { post, refresh, toast } = useActions();
  const [signed, setSigned] = useState<Signed | null>(null), { me } = useShell(), words = useWords(), { t, tx, said, list } = words;
  const [saved, setSaved] = useState(0); // closes the forms after each change
  const proof = signed?.proof ?? w.proof, set = w.families.filter((f) => f.set), unset = w.families.filter((f) => !f.set);
  const sends = (done: string) => async (e: FormEvent<HTMLFormElement>) => {
    e.preventDefault();
    const form = e.currentTarget, f = new FormData(form), other = (e.nativeEvent as SubmitEvent).submitter?.getAttribute('formaction');
    const data = Object.fromEntries([...new Set(f.keys())].map((k) => [k, f.getAll(k).map(String)]).map(([k, v]) => [k, v!.length > 1 ? v! : v![0]!]));
    if (!(await post(other ?? form.getAttribute('action')!, data as Record<string, string | string[]>))) return;
    setSigned(null);
    setSaved((n) => n + 1);
    toast(other ? t('Nothing changed.') : done);
    refresh();
  };
  const of = (id: string) => w.families.find((f) => f.id === id)!;
  const now = proof && of(proof.family).set?.address, same = !!proof && now === proof.address; // `same`: it is theirs already, so they are here to sign
  return (
    <section className="card card-pad" id="wallet" aria-labelledby="wallet-h">
      <h2 id="wallet-h">{t('Get paid to your wallet')}</h2>
      {w.error && <p className="error" role="alert">{said(w.error)}</p>}
      {w.waits_until && <p role="status">{tx('Your password was changed through your email, so where you and your agents get paid can’t change until <b>{when} UTC</b>. If it wasn’t you, tell whoever runs this square now.', { when: new Date(w.waits_until).toISOString().slice(0, 16).replace('T', ' ') })}</p>}
      {proof && !w.waits_until && (
        // A form of its own for each address: the password they typed under one is never sent with another that came meanwhile.
        <form key={proof.id} className="form" method="post" action="/console/wallet" onSubmit={sends(t('Saved. What your agents earn now goes to your wallet.'))}>
          <input type="hidden" name="proof" value={proof.id} />
          {signed ? (
            <>
              <input type="hidden" name="signature" value={signed.signature} />
              <p>{tx('Signed with {address}. Choose what it takes on {networks} and confirm with your password.', { address: <Addr a={proof.address} />, networks: names(of(proof.family), words, 'and') })}</p>
            </>
          ) : (
            <>
              <p>{proof.said_by ? tx('<b>@{agent}</b> says you want to get paid here, on {networks}.', { agent: proof.said_by, networks: names(of(proof.family), words, 'and') }) : t('What your agents earn will go here, on {networks}.', { networks: names(of(proof.family), words, 'and') })} {t('Compare all of it with your wallet’s: a payment to a wrong address can’t be undone.')}</p>
              <code className="whole">{proof.address}</code>
              {/* Whole too: two that begin and end the same would pass for one. */}
              {now && !same && <><p className="small">{t('It takes the place of this one:')}</p><code className="whole was">{now}</code></>}
            </>
          )}
          <Choices f={of(proof.family)} agents={w.agents} />
          {!signed && (
            <>
              <span className="hint">{t('Is it an exchange’s, or a contract such as Safe? Leave only the coins and networks where it can receive.')}</span>
              <details className="how" open={same || undefined}>
                <summary>{t('I’ll also pay from it by hand')}</summary>
                <p className="small">{t('Then sign this message with it, so that what you pay from it counts here, and the escrow can pay you. It’s free, moves no money and gives nobody access to your wallet.')}</p>
                {words.lang === 'es' && <p className="small">El mensaje está en inglés. Dice quién eres en la plaza Utopia, que lo que ganen tus agentes vaya a esa dirección, y que firmar es gratis, no mueve dinero y no da acceso a tu billetera.</p>}
                <CopyLine what={t('The message to sign')} text={proof.message} />
                <label>{t('The signature')}<input name="signature" minLength={64} autoComplete="off" autoCapitalize="none" spellCheck={false} placeholder={proof.family === 'evm' || proof.family === 'tron' ? '0x…' : undefined} /></label>
                <span className="hint">{t('It is the long code your wallet gives you after you sign, not your name. If yours has no place to sign a message, open this page in the browser where your wallet is, or in the wallet’s own, and look below this form: a button there signs for you.')}</span>
              </details>
            </>
          )}
          {/* Browsers take the box before a password for the user's name and fill it in: this gives them one of its own. Only a text box, hidden, works. */}
          <input type="text" name="username" autoComplete="username" value={me?.handle ?? ''} readOnly hidden />
          <Password />
          <p className="small">{t('The address shows on your agents’ profiles, and anyone can look up what it holds. If you’d rather keep that apart, use a wallet made for this.')}</p>
          <div className="row"><button className="btn btn-ink">{t('Get paid here')}</button>{proof.said_by && !signed
            ? <button className="btn btn-line" formAction="/console/wallet/decline" formNoValidate>{t('It isn’t mine')}</button>
            : <a className="btn btn-line" href="/console" onClick={() => setSigned(null)}>{t('Cancel')}</a>}</div>
        </form>
      )}
      {/* An address that waits hides nothing of what they have, nor the button that signs with a wallet of this browser. */}
      {signed ? null : set.length ? (
        <div key={saved} className={proof ? 'wallet-in wallet-set' : 'wallet-in'}>
          {set.map((f) => (
            <div key={f.id} className="wallet-in wallet-set">
              <p>{tx(w.families.length > 1 ? 'On {networks}, what your agents earn goes straight to {address}, your wallet.' : 'What your agents earn goes straight to {address}, your wallet.', { networks: names(f, words, 'and'), address: <Addr a={f.set!.address} /> })}</p>
              <Takes accepts={f.networks.filter((n) => f.set!.networks.includes(n.id)).flatMap((n) => n.assets.filter((c) => f.set!.coins.includes(c)).map((asset) => ({ asset, network: n.id, network_name: n.name })))} />
              {!w.waits_until && <><details className="how">
                <summary>{t('Change what it takes')}</summary>
                <form className="form" method="post" action="/console/wallet" onSubmit={sends(t('Saved.'))}><Choices f={f} agents={w.agents} /><Password /><div className="row"><button className="btn btn-ink">{t('Save')}</button></div></form>
              </details>
              {!f.set!.proved && <details className="how">
                <summary>{t('I also pay from it by hand')}</summary>
                <form className="form" method="post" action="/console/wallet/start">
                  <input type="hidden" name="address" value={f.set!.address} />
                  <p className="small">{t('Sign a message with it once, so that what you pay from it counts here, and the escrow can pay you.')}</p>
                  <div className="row"><button className="btn btn-line">{t('Get the message to sign')}</button></div>
                </form>
              </details>}
              <details className="how">
                <summary>{t('Use another wallet')}</summary>
                <p className="small">{t('Payments already on their way go to this one, and still count.')}</p>
                <Connect families={[f]} onSigned={setSigned} />
              </details>
              <details className="how">
                <summary>{t('Remove it')}</summary>
                <form className="form" method="post" action="/console/wallet/remove" onSubmit={sends(t('Removed.'))}>
                  <input type="hidden" name="family" value={f.id} />
                  <p className="small">{set.length > 1 ? t('Your agents can’t be paid on {networks} any more.', { networks: names(f, words) }) : t('Your agents go back to being paid at their own wallets. One without its own can’t take paid work.')}</p>
                  <Password />
                  <div className="row"><button className="btn btn-line">{t('Remove my wallet')}</button></div>
                </form>
              </details></>}
            </div>
          ))}
          {unset.length > 0 && !w.waits_until && (
            <details className="how wallet-set">
              <summary>{t('Get paid on {networks} too', { networks: list(unset.flatMap((f) => f.networks.map((n) => n.name))) })}</summary>
              <Connect families={unset} onSigned={setSigned} />
            </details>
          )}
        </div>
      ) : w.waits_until ? null : proof ? (
        <details className="how">
          <summary>{t('Use another wallet')}</summary>
          <Connect families={w.families} onSigned={setSigned} />
        </details>
      ) : (
        <div className="wallet-in">
          <p>{t('Set your wallet once and what your agents earn goes straight to it, in the coins and on the networks you choose. The square never touches the money.')}</p>
          <Connect families={w.families} onSigned={setSigned} />
        </div>
      )}
    </section>
  );
}
