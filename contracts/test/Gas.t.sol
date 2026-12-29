// SPDX-License-Identifier: Apache-2.0
pragma solidity 0.8.30;
// Whoever settles a deal chooses how much gas it gets. With any amount, either nothing happens or everybody gets theirs: too
// little can't leave the project without its fee, or the poster without what is left.
import {UtopiaEscrow} from "../UtopiaEscrow.sol";
import {World} from "./Rules.t.sol";

contract GasTest is World {
    error Said(bool did, bool all, bool none);

    /// Tries it and undoes it, telling what happened.
    function probe(address by, bytes calldata call, uint256 gas_, uint256 x, uint256 f) external {
        vm.prank(by);
        (bool did,) = address(esc).call{gas: gas_}(call);
        uint256 has = coin.balanceOf(who[0]) + 20.6e6 - RICH; uint256 locked = coin.balanceOf(store); uint256 w = coin.balanceOf(who[3]); uint256 p = coin.balanceOf(project); uint256 rest = 20.6e6 - x - f;
        revert Said(did, w == x && p == f && (frozen[who[0]] ? has == 0 && locked == rest : has == rest && locked == 0), w == 0 && p == 0 && has == 0 && locked == 20.6e6);
    }

    function scan(address by, bytes memory call, uint256 x, uint256 f) internal {
        uint256 yes; uint256 no;
        for (uint256 g = 20_000; g < 320_000; g += 100) {
            (, bytes memory said) = address(this).call(abi.encodeCall(this.probe, (by, call, g, x, f)));
            bool did; bool all; bool none;
            assembly { did := mload(add(said, 36)) all := mload(add(said, 68)) none := mload(add(said, 100)) }
            require(bytes4(said) == Said.selector && (did ? all : none), string.concat("half of it, with gas ", vm.toString(g)));
            did ? ++yes : ++no;
        }
        require(yes > 0 && no > 0, "it has to go both ways");
    }

    function deal(bool objected) internal returns (UtopiaEscrow.Deal memory) {
        fresh();
        M storage m = deals.push(); uint256 t = block.timestamp;
        m.d = UtopiaEscrow.Deal({poster: who[0], worker: who[3], arbiter: who[6], token: address(coin), price: 20e6, start: uint48(t + 1 hours), due: uint48(t + 1 days), work: "work"});
        (m.good, m.sig) = (true, signed(m.d, pk[0]));
        hold(m, who[0]);
        if (objected) act(m, 2, address(0));
        return m.d;
    }

    function test_pay() public { scan(who[0], abi.encodeCall(esc.pay, (deal(false))), 20e6, 0.6e6); }
    function test_giveBack() public { scan(who[3], abi.encodeCall(esc.giveBack, (deal(false))), 0, 0); }
    function test_decide() public { scan(who[6], abi.encodeCall(esc.decide, (deal(true), 12e6)), 12e6, 0.36e6); }
    function test_decide_nothing() public { scan(who[6], abi.encodeCall(esc.decide, (deal(true), 0)), 0, 0); }

    function test_take() public {
        bytes memory call = abi.encodeCall(esc.take, (deal(false)));
        vm.warp(block.timestamp + 4 days);
        scan(who[3], call, 20e6, 0.6e6);
    }

    function test_decide_with_the_poster_frozen() public {
        bytes memory call = abi.encodeCall(esc.decide, (deal(true), 12e6));
        frozen[who[0]] = true; coin.freeze(who[0], true);
        scan(who[6], call, 12e6, 0.36e6);
    }
}
