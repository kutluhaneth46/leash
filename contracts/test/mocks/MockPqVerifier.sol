// SPDX-License-Identifier: MIT
pragma solidity 0.8.24;

/// @notice Stands in for the ML-DSA-65 precompile Aevum will ship. It answers with a configured result, and
///         only says yes when the input has the layout from the QDay wiki: abi.encode(publicKey, message,
///         signature) with a 1952 byte key, the 32 byte digest and a 3309 byte signature.
contract MockPqVerifier {
    bool public answer = true;
    bool public broken;

    function set(bool answer_, bool broken_) external {
        answer = answer_;
        broken = broken_;
    }

    fallback(bytes calldata input) external returns (bytes memory) {
        require(!broken, "precompile failure");
        (bytes memory pk, bytes memory message, bytes memory sig) = abi.decode(input, (bytes, bytes, bytes));
        bool layout = pk.length == 1952 && message.length == 32 && sig.length == 3309;
        return abi.encode(answer && layout);
    }
}
