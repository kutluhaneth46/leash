// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

import {TestUSD8} from "./TestUSD8.sol";

/// @notice A hostile token that calls back into a target during every transfer, to prove the guard holds.
contract ReentrantUSD8 is TestUSD8 {
    address public target;
    bytes public payload;
    bool public lastCallSucceeded;
    bytes public lastRevert;

    function arm(address target_, bytes calldata payload_) external {
        target = target_;
        payload = payload_;
    }

    function _update(address from, address to, uint256 value) internal override {
        super._update(from, to, value);
        if (target != address(0) && from == target) {
            address t = target;
            target = address(0);
            (lastCallSucceeded, lastRevert) = t.call(payload);
        }
    }
}
