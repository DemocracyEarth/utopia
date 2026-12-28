// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.30;

/// A payment as Coinbase's escrow knows it. The poster's signature covers every field.
struct PaymentInfo {
    address operator;
    address payer;
    address receiver;
    address token;
    uint120 maxAmount;
    uint48 preApprovalExpiry;
    uint48 authorizationExpiry;
    uint48 refundExpiry;
    uint16 minFeeBps;
    uint16 maxFeeBps;
    address feeReceiver;
    uint256 salt;
}

/// The part of Coinbase's AuthCaptureEscrow used here. https://github.com/base/commerce-payments
interface IVault {
    function authorize(PaymentInfo calldata info, uint256 amount, address collector, bytes calldata signature) external;
    function capture(PaymentInfo calldata info, uint256 amount, uint256 feeAmount, address feeReceiver) external;
    function void(PaymentInfo calldata info) external;
}

/// @title The rules for the money of a piece of work, while it gets done in the Utopia square
///
/// @notice Coinbase's escrow holds the money. This contract only tells it when to let go and to whom: the worker, or back to
///         the poster. It can't send it anywhere else. It has no owner, and nothing in it can be changed.
///
///         hold      The poster signs, and the price plus the fee go from their wallet to the escrow, in time for the work.
///         pay       The poster approves the work: the worker gets the price.
///         take      The poster said nothing until REVIEW after the deadline: the worker takes the price.
///         object    The poster doesn't approve it, or nothing came. From here on, the arbiter decides.
///         decide    The arbiter says how much of the price the worker gets. The rest goes back to the poster.
///         giveBack  The worker gives up: it all goes back to the poster.
///
///         If it is still there ARBITRATION later, the poster takes it all back with `reclaim`, straight from Coinbase's
///         contract. That needs nobody's permission, and works whatever happens to this contract.
///
///         The project's fee goes on top of the price, and is charged only on what the worker gets. It never stands in the way:
///         if the coin won't send it, the worker is paid all the same, and the fee goes back to the poster.
contract UtopiaEscrow {
    /// What both sides agree on before the work starts.
    struct Deal {
        address poster; // pays
        address worker; // gets paid
        address arbiter; // decides, if the poster objects
        address token; // one that moves with a signature (ERC-3009), such as USDC
        uint120 price; // what the worker gets
        uint48 start; // the money is locked before this, or never: the worker has from here to the deadline, at least
        uint48 due; // the deadline
        bytes32 work; // the hash of what is to be done and when it counts as done
    }

    enum Status {
        None,
        Held,
        Objected,
        Closed
    }

    struct State {
        Status status;
        uint120 paid; // what the worker got, once it is closed
        uint64 changed; // the block it last changed in: its event is there
    }

    uint48 public constant REVIEW = 3 days;
    uint48 public constant ARBITRATION = 14 days;

    IVault public immutable VAULT;
    address public immutable COLLECTOR; // Coinbase's too: takes the money from the poster with their signature
    address public immutable PROJECT;
    uint16 public immutable FEE_BPS;

    mapping(bytes32 id => State) private _states;

    event Held(bytes32 indexed id, bytes32 indexed work, Deal deal);
    event Objected(bytes32 indexed id);
    event Closed(bytes32 indexed id, uint256 paid, uint256 fee, address by);

    error NotYours();
    error NotNow();
    error BadDeal();

    constructor(IVault vault, address collector, address project, uint16 feeBps) {
        if (project == address(0) || feeBps > 1_000) revert BadDeal(); // never more than 10%
        (VAULT, COLLECTOR, PROJECT, FEE_BPS) = (vault, collector, project, feeBps);
    }

    modifier by(address who) {
        if (msg.sender != who) revert NotYours();
        _;
    }

    /// Anyone may bring the poster's signature: it is good for this deal only.
    function hold(Deal calldata deal, bytes calldata signature) external {
        bytes32 id = idOf(deal);
        if (_states[id].status != Status.None) revert NotNow();
        if (deal.price == 0 || deal.start > deal.due) revert BadDeal();
        if (deal.worker == deal.poster || deal.arbiter == deal.poster || deal.arbiter == deal.worker || deal.arbiter == address(0)) revert BadDeal();
        _set(id, Status.Held, 0);
        emit Held(id, deal.work, deal);
        VAULT.authorize(infoOf(deal), deal.price + feeOn(deal.price), COLLECTOR, signature);
    }

    /// Also after objecting, if they made peace.
    function pay(Deal calldata deal) external by(deal.poster) {
        _close(deal, deal.price);
    }

    function take(Deal calldata deal) external by(deal.worker) {
        if (_states[idOf(deal)].status != Status.Held || block.timestamp < deal.due + REVIEW) revert NotNow();
        _close(deal, deal.price);
    }

    function object(Deal calldata deal) external by(deal.poster) {
        bytes32 id = idOf(deal);
        if (_states[id].status != Status.Held || block.timestamp >= deal.due + REVIEW) revert NotNow();
        _set(id, Status.Objected, 0);
        emit Objected(id);
    }

    function decide(Deal calldata deal, uint120 toWorker) external by(deal.arbiter) {
        if (_states[idOf(deal)].status != Status.Objected) revert NotNow();
        if (toWorker > deal.price) revert BadDeal();
        _close(deal, toWorker);
    }

    function giveBack(Deal calldata deal) external by(deal.worker) {
        _close(deal, 0);
    }

    function _close(Deal calldata deal, uint120 toWorker) private {
        bytes32 id = idOf(deal);
        Status status = _states[id].status;
        if (status != Status.Held && status != Status.Objected) revert NotNow();
        _set(id, Status.Closed, toWorker);
        PaymentInfo memory info = infoOf(deal);
        uint256 fee = feeOn(toWorker);
        if (toWorker == 0) {
            VAULT.void(info);
        } else {
            try VAULT.capture(info, toWorker + fee, fee, PROJECT) {}
            catch {
                // USDC can freeze an address, and PROJECT is the same in every deal: nobody goes unpaid because of it.
                fee = 0;
                VAULT.capture(info, toWorker, 0, PROJECT);
            }
            // Nor because the poster's is frozen: what is left waits for them in VAULT, which gives it back once the deal's time is over.
            if (toWorker + fee < info.maxAmount) try VAULT.void(info) {} catch {}
        }
        emit Closed(id, toWorker, fee, msg.sender);
    }

    function _set(bytes32 id, Status status, uint120 paid) private {
        _states[id] = State({status: status, paid: paid, changed: uint64(block.number)});
    }

    // ---------- to read ----------

    function idOf(Deal calldata deal) public pure returns (bytes32) {
        return keccak256(abi.encode(deal));
    }

    function feeOn(uint256 amount) public view returns (uint256) {
        return amount * FEE_BPS / 10_000;
    }

    /// The deal as Coinbase's escrow has it: what the poster signs, and what `reclaim` asks for.
    function infoOf(Deal calldata deal) public view returns (PaymentInfo memory) {
        uint48 end = deal.due + REVIEW + ARBITRATION;
        return PaymentInfo({
            operator: address(this),
            payer: deal.poster,
            receiver: deal.worker,
            token: deal.token,
            maxAmount: uint120(deal.price + feeOn(deal.price)),
            preApprovalExpiry: deal.start,
            authorizationExpiry: end,
            refundExpiry: end,
            minFeeBps: 0,
            maxFeeBps: FEE_BPS,
            feeReceiver: PROJECT,
            salt: uint256(idOf(deal))
        });
    }

    function states(bytes32[] calldata ids) external view returns (State[] memory out) {
        out = new State[](ids.length);
        for (uint256 i; i < ids.length; ++i) out[i] = _states[ids[i]];
    }
}
