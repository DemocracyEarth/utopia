// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.30;
// Everything anybody can do with a deal, in random order and at random times, over the very code Coinbase runs on Base. The
// rules are written here a second time, apart from the contract (docs/adr/005-escrow.md). After each step every balance must
// be what they say, and nobody may have done what isn't theirs to do. tests/escrow.test.ts runs it. To go further:
//   SEED=1 SEQS=5000 STEPS=100 forge test --root contracts -vv
import {UtopiaEscrow, IVault, PaymentInfo} from "../UtopiaEscrow.sol";

interface Vm {
    function etch(address, bytes calldata) external;
    function chainId(uint256) external;
    function warp(uint256) external;
    function prank(address) external;
    function sign(uint256 key, bytes32 digest) external pure returns (uint8 v, bytes32 r, bytes32 s);
    function addr(uint256 key) external pure returns (address);
    function envOr(string calldata, uint256) external view returns (uint256);
    function readFile(string calldata) external view returns (string memory);
    function parseJsonKeys(string calldata json, string calldata key) external pure returns (string[] memory);
    function parseJsonBytes(string calldata json, string calldata key) external pure returns (bytes memory);
    function parseAddress(string calldata) external pure returns (address);
    function toString(uint256) external pure returns (string memory);
}

interface IFull is IVault {
    function reclaim(PaymentInfo calldata info) external;
    function charge(PaymentInfo calldata info, uint256 amount, address collector, bytes calldata data, uint16 feeBps, address feeReceiver) external;
    function refund(PaymentInfo calldata info, uint256 amount, address collector, bytes calldata data) external;
    function getHash(PaymentInfo calldata info) external view returns (bytes32);
    function getTokenStore(address operator) external view returns (address);
}

/// The local chains' test coin: it moves with a signature and freezes addresses, as USDC does.
interface ICoin {
    function mint(address to, uint256 value) external;
    function freeze(address who, bool on) external;
    function balanceOf(address) external view returns (uint256);
    function DOMAIN_SEPARATOR() external view returns (bytes32);
}

/// What there is in Coinbase's and in ours, kept apart from both, and every step anybody can take.
abstract contract World {
    Vm constant vm = Vm(address(uint160(uint256(keccak256("hevm cheat code")))));
    IFull constant VAULT = IFull(0xf96815976523E00e65Be8f34cA5e64b4f41EB19c);
    address constant COLLECTOR = 0x8612dfdc421f80336cd14E8EF9cb1E765dB5ab88;
    uint256 constant RICH = 500e6;
    bytes32 constant AUTHORIZATION = keccak256("ReceiveWithAuthorization(address from,address to,uint256 value,uint256 validAfter,uint256 validBefore,bytes32 nonce)");

    event log_named_uint(string key, uint256 val);

    // What the rules say, kept apart from the contract.
    enum S { None, Held, Objected, Closed, Reclaimed }
    struct M { UtopiaEscrow.Deal d; uint256 key; bytes sig; bool good; S s; uint256 paid; uint256 left; } // left: what waits for a frozen poster

    bytes coinCode;
    ICoin coin;
    UtopiaEscrow esc;
    address store;
    address project;
    uint256[3] pk = [uint256(0xA11CE1), 0xA11CE2, 0xA11CE3];
    address[] who; // 0-2 posters, 3-5 workers, 6-7 arbiters, 8 a stranger, 9 the project
    mapping(address => uint256) want;
    mapping(address => bool) frozen;
    M[] deals;
    uint256 r;
    uint256 seedNow;
    uint256 stepNow;
    uint256 nth; // the deal this step is about
    uint256 waits; // one that left money for a frozen poster, counted from 1
    mapping(string => uint256) done;

    function rnd(uint256 n) internal returns (uint256) { r = uint256(keccak256(abi.encode(r))); return r % n; }
    function fee(uint256 a) internal pure returns (uint256) { return a * 300 / 10_000; }
    function total(M storage m) internal view returns (uint256) { return uint256(m.d.price) + fee(m.d.price); }
    function review(M storage m) internal view returns (uint256) { return uint256(m.d.due) + 3 days; }
    function end(M storage m) internal view returns (uint256) { return uint256(m.d.due) + 17 days; }
    function open(M storage m) internal view returns (bool) { return m.s == S.Held || m.s == S.Objected; }

    function fail(string memory what) internal view { revert(string.concat(what, " | seed ", vm.toString(seedNow), " step ", vm.toString(stepNow))); }

    function setUp() public {
        vm.chainId(8453);
        vm.warp(1_800_000_000);
        string memory kept = vm.readFile("../scripts/localchain/coinbase-escrow.json");
        string[] memory at = vm.parseJsonKeys(kept, "$.code");
        for (uint256 i; i < at.length; ++i) vm.etch(vm.parseAddress(at[i]), vm.parseJsonBytes(kept, string.concat("$.code['", at[i], "']")));
        coinCode = abi.encodePacked(vm.parseJsonBytes(vm.readFile("../scripts/localchain/MockToken.json"), "$.bytecode"), abi.encode("USD Coin", "USDC", uint8(6)));
        for (uint256 i; i < 3; ++i) who.push(vm.addr(pk[i]));
        for (uint256 i; i < 7; ++i) who.push(address(uint160(uint256(keccak256(abi.encode("utopia rules", i))))));
        project = who[9];
    }

    function sequence(uint256 seed, uint256 steps) internal {
        seedNow = seed; r = uint256(keccak256(abi.encode("seed", seed)));
        fresh();
        for (stepNow = 0; stepNow < steps; ++stepNow) { step(); check(); }
    }

    /// A new coin and a new escrow, where nothing has happened yet.
    function fresh() internal {
        delete deals; waits = 0;
        bytes memory code = coinCode; address made;
        assembly { made := create(0, add(code, 0x20), mload(code)) }
        coin = ICoin(made);
        esc = new UtopiaEscrow(VAULT, COLLECTOR, project, 300);
        store = VAULT.getTokenStore(address(esc));
        for (uint256 i; i < who.length; ++i) { frozen[who[i]] = false; want[who[i]] = i < 3 ? RICH : 0; coin.mint(who[i], want[who[i]]); }
    }

    function step() internal {
        uint256 a = rnd(20);
        if (deals.length == 0 || a < 4) return newDeal();
        nth = waits > 0 && rnd(3) == 0 ? waits - 1 : rnd(deals.length);
        M storage m = deals[nth];
        if (m.left > 0 && rnd(2) == 0) return comesBack(m);
        if (a < 7) return time(m);
        if (a == 7 && rnd(2) == 0) return freeze(m);
        if (a == 8) return direct(m);
        if (a == 9) return hold(m, who[rnd(10)]); // again, or late, or by whoever has the signature
        uint256 k = rnd(6);
        if (m.s == S.Objected && rnd(2) == 0) k = 3; // the arbiter has its turn
        act(m, k, rnd(4) == 0 ? who[rnd(10)] : address(0));
    }

    /// The poster was frozen when the deal ended. One day the issuer lets go, and in time what was left is theirs to take: nobody
    /// else can touch it, and nobody can settle that deal again.
    function comesBack(M storage m) internal {
        uint256 k = rnd(5);
        if (k == 0 && block.timestamp < end(m)) vm.warp(end(m) - rnd(2));
        else if (k == 1 && frozen[m.d.poster]) { frozen[m.d.poster] = false; coin.freeze(m.d.poster, false); }
        else act(m, k == 2 ? 5 : rnd(5), address(0));
    }

    function time(M storage m) internal {
        uint256 k = rnd(9); uint256 t = block.timestamp;
        uint256 to = k == 0 ? m.d.start - 1 : k == 1 ? m.d.start : k == 2 ? m.d.due : k == 3 ? review(m) - 1 : k == 4 ? review(m) : k == 5 ? end(m) - 1 : k == 6 ? end(m) : t + rnd(8 hours);
        if (to > t) vm.warp(to);
    }

    function freeze(M storage m) internal {
        uint256 k = rnd(6); address a = k < 2 ? project : k == 2 ? m.d.worker : m.d.poster;
        frozen[a] = !frozen[a]; coin.freeze(a, frozen[a]);
    }

    /// The same deal but for one thing, with the signature of the first or one of its own: each is another deal.
    function twin() internal {
        M storage a = deals[rnd(deals.length)]; M storage m = deals.push();
        (m.key, m.d) = (a.key, a.d);
        uint256 k = rnd(6);
        if (k == 0) m.d.work = keccak256(abi.encode(r));
        if (k == 1) m.d.arbiter = m.d.arbiter == who[6] ? who[7] : who[6];
        if (k == 2) m.d.worker = m.d.worker == who[3] ? who[4] : who[3];
        if (k == 3) m.d.price = m.d.price == 0 ? 1 : m.d.price - 1;
        if (k == 4) m.d.start = m.d.start - 1;
        if (k == 5) m.d.due = m.d.due + 1;
        for (uint256 i; i + 1 < deals.length; ++i) if (keccak256(abi.encode(deals[i].d)) == keccak256(abi.encode(m.d))) { deals.pop(); return; } // back to one there already was
        m.good = rnd(2) == 0;
        m.sig = m.good ? signed(m.d, m.key) : a.sig;
        hold(m, rnd(3) == 0 ? who[rnd(10)] : m.d.poster);
        if (m.s == S.Held) done["twins held"]++;
    }

    function newDeal() internal {
        if (deals.length > 0 && rnd(3) == 0) return twin();
        uint256 p = rnd(3); uint256 t = block.timestamp;
        M storage m = deals.push();
        uint256 size = rnd(12);
        m.key = pk[p];
        m.d = UtopiaEscrow.Deal({
            poster: who[p], worker: who[3 + rnd(3)], arbiter: who[6 + rnd(2)], token: address(coin),
            price: uint120(size == 0 ? 0 : size == 1 ? 1 + rnd(40) : size == 2 ? type(uint120).max - rnd(3) : 1 + rnd(50e6)),
            start: uint48(t + rnd(2 days)), due: 0, work: keccak256(abi.encode(r))
        });
        m.d.due = uint48(m.d.start + rnd(3 days));
        uint256 odd = rnd(30);
        if (odd == 0) m.d.worker = m.d.poster;
        if (odd == 1) m.d.arbiter = m.d.poster;
        if (odd == 2) m.d.arbiter = m.d.worker;
        if (odd == 3) m.d.arbiter = address(0);
        if (odd == 4) m.d.due = m.d.start - 1;
        m.good = odd != 5;
        m.sig = signed(m.d, m.good ? m.key : pk[(p + 1) % 3]);
        hold(m, rnd(3) == 0 ? who[rnd(10)] : m.d.poster);
    }

    function signed(UtopiaEscrow.Deal storage d, uint256 key) internal view returns (bytes memory) {
        PaymentInfo memory i = esc.infoOf(d);
        i.payer = address(0);
        bytes32 h = keccak256(abi.encode(AUTHORIZATION, d.poster, COLLECTOR, uint256(i.maxAmount), uint256(0), uint256(d.start), VAULT.getHash(i)));
        (uint8 v, bytes32 rr, bytes32 ss) = vm.sign(key, keccak256(abi.encodePacked("\x19\x01", coin.DOMAIN_SEPARATOR(), h)));
        return abi.encodePacked(rr, ss, v);
    }

    function hold(M storage m, address by) internal {
        UtopiaEscrow.Deal storage d = m.d;
        bool ok = m.s == S.None && d.price > 0 && d.start <= d.due && d.worker != d.poster && d.arbiter != d.poster && d.arbiter != d.worker && d.arbiter != address(0)
            && block.timestamp < d.start && m.good && want[d.poster] >= total(m) && !frozen[d.poster];
        vm.prank(by);
        (bool did,) = address(esc).call(abi.encodeCall(esc.hold, (d, m.sig)));
        if (did != ok) fail(ok ? "hold: refused" : "hold: allowed");
        if (!did) { done[m.s == S.None ? "refused" : "replayed, refused"]++; return; }
        want[d.poster] -= total(m); want[store] += total(m); m.s = S.Held;
        done[by == d.poster ? "held" : "held by another"]++;
    }

    /// The worker gets `x`, and the poster what is left. If theirs is the frozen address, it waits for them at Coinbase's contract.
    function settles(M storage m, uint256 x) internal view returns (bool) {
        if (!open(m)) return false;
        return x == 0 ? !frozen[m.d.poster] : block.timestamp < end(m) && !frozen[m.d.worker];
    }

    function settle(M storage m, uint256 x) internal {
        uint256 f = frozen[project] ? 0 : fee(x);
        if (frozen[project] && fee(x) > 0) done["with the project frozen"]++;
        uint256 rest = total(m) - x - f;
        if (rest > 0 && frozen[m.d.poster]) { m.left = rest; rest = 0; waits = nth + 1; done["left for a frozen poster"]++; }
        want[store] -= x + f + rest; want[m.d.worker] += x; want[project] += f; want[m.d.poster] += rest;
        m.s = S.Closed; m.paid = x;
    }

    function act(M storage m, uint256 k, address other) internal {
        UtopiaEscrow.Deal storage d = m.d;
        address right = k == 0 || k == 2 || k == 5 ? d.poster : k == 3 ? d.arbiter : d.worker;
        address by = other == address(0) ? right : other;
        bool mine = by == right; bool ok; bytes memory call; address to = address(esc); uint256 x = d.price; S was = m.s;
        if (k == 0) { call = abi.encodeCall(esc.pay, (d)); ok = settles(m, x); }
        else if (k == 1) { call = abi.encodeCall(esc.take, (d)); ok = m.s == S.Held && block.timestamp >= review(m) && settles(m, x); }
        else if (k == 2) { call = abi.encodeCall(esc.object, (d)); ok = m.s == S.Held && block.timestamp < review(m); }
        else if (k == 3) {
            uint256 y = rnd(6); x = y == 0 ? 0 : y == 1 ? d.price : y == 2 ? uint256(d.price) + 1 : rnd(uint256(d.price) + 1);
            if (x > type(uint120).max) x = type(uint120).max;
            call = abi.encodeCall(esc.decide, (d, uint120(x))); ok = m.s == S.Objected && x <= d.price && settles(m, x);
        }
        else if (k == 4) { x = 0; call = abi.encodeCall(esc.giveBack, (d)); ok = settles(m, 0); }
        else { to = address(VAULT); call = abi.encodeCall(VAULT.reclaim, (esc.infoOf(d))); ok = (open(m) || m.left > 0) && block.timestamp >= end(m) && !frozen[d.poster]; }
        ok = ok && mine;
        vm.prank(by);
        (bool did,) = to.call(call);
        string memory name = ["pay", "take", "object", "decide", "giveBack", "reclaim"][k];
        if (did != ok) fail(string.concat(name, ok ? ": refused" : ": allowed"));
        if (!did) { done[frozen[d.worker] || frozen[d.poster] ? "refused by a frozen address" : "refused"]++; return; }
        if (k == 2) { m.s = S.Objected; done["objected"]++; return; }
        if (k == 5 && m.left > 0) { want[store] -= m.left; want[d.poster] += m.left; m.left = 0; done["left, and taken back"]++; return; }
        if (k == 5) { want[store] -= total(m); want[d.poster] += total(m); m.s = S.Reclaimed; done["reclaimed"]++; return; }
        settle(m, x);
        done[k == 0 ? (was == S.Objected ? "paid after objecting" : "paid") : k == 1 ? "taken" : k == 3 ? (x == 0 ? "decided nothing" : "decided") : "given back"]++;
    }

    /// Whoever goes to Coinbase's contract without ours gets nowhere.
    function direct(M storage m) internal {
        PaymentInfo memory i = esc.infoOf(m.d); address by = who[rnd(10)]; uint256 k = rnd(5); uint256 x = i.maxAmount; bytes memory call;
        if (k == 0) call = abi.encodeCall(VAULT.authorize, (i, x, COLLECTOR, m.sig));
        if (k == 1) call = abi.encodeCall(VAULT.capture, (i, x, 0, project));
        if (k == 2) call = abi.encodeCall(VAULT.void, (i));
        if (k == 3) call = abi.encodeCall(VAULT.charge, (i, x, COLLECTOR, m.sig, 300, project));
        if (k == 4) call = abi.encodeCall(VAULT.refund, (i, x, COLLECTOR, m.sig));
        vm.prank(by);
        (bool did,) = address(VAULT).call(call);
        if (did) fail("somebody moved it without our contract");
    }

    function check() internal view {
        for (uint256 i; i < who.length; ++i) if (coin.balanceOf(who[i]) != want[who[i]]) fail(string.concat("the balance of ", vm.toString(i)));
        uint256 held; bytes32[] memory ids = new bytes32[](deals.length);
        for (uint256 i; i < deals.length; ++i) { held += open(deals[i]) ? total(deals[i]) : deals[i].left; ids[i] = esc.idOf(deals[i].d); }
        if (coin.balanceOf(store) != held || want[store] != held) fail("what is locked");
        if (coin.balanceOf(address(esc)) != 0 || coin.balanceOf(COLLECTOR) != 0) fail("money on the way");
        UtopiaEscrow.State[] memory st = esc.states(ids);
        for (uint256 i; i < deals.length; ++i) {
            M storage m = deals[i];
            // A deal taken back at Coinbase's contract stays as it was in ours: whoever reads it has to look there too.
            if (m.s != S.Reclaimed && uint8(st[i].status) != uint8(m.s)) fail("the state it tells");
            if (st[i].paid != m.paid) fail("what it says it paid");
        }
    }
}

contract RulesTest is World {
    function test_rules() public {
        uint256 n = vm.envOr("SEQS", uint256(200)); uint256 from = vm.envOr("SEED", uint256(1)); uint256 steps = vm.envOr("STEPS", uint256(60));
        for (uint256 k; k < n; ++k) sequence(from + k, steps);
        string[17] memory names = ["held", "twins held", "held by another", "paid", "paid after objecting", "taken", "objected", "decided", "decided nothing", "given back", "reclaimed", "refused", "with the project frozen", "refused by a frozen address", "replayed, refused", "left for a frozen poster", "left, and taken back"];
        for (uint256 i; i < names.length; ++i) emit log_named_uint(names[i], done[names[i]]);
    }
}
