// SPDX-License-Identifier: MIT
pragma solidity 0.8.28;

/// @notice Adds `m` units of balance to a note commitment: returns C + m*G on BabyJubjub.
/// @dev The twisted Edwards addition law here is complete, so no input needs special handling.
library BabyJub {
    uint256 internal constant P = 21888242871839275222246405745257275088548364400416034343698204186575808495617;
    uint256 private constant A = 168700;
    uint256 private constant D = 168696;
    // Generator G, from circuits/generators.json.
    uint256 internal constant GX = 2152725181761067624381776755831032197530343110643185719842501855140328751156;
    uint256 internal constant GY = 10652216730364173901892305807747886965327409078096256460595333455401527148038;

    error InverseFailed();

    function addBalance(uint256 cx, uint256 cy, uint64 m) internal view returns (uint256, uint256) {
        (uint256 x, uint256 y, uint256 z) = (0, 1, 1);
        for (uint256 i = 64; i > 0; --i) {
            (x, y, z) = _add(x, y, z, x, y, z);
            if ((m >> (i - 1)) & 1 == 1) (x, y, z) = _add(x, y, z, GX, GY, 1);
        }
        (x, y, z) = _add(x, y, z, cx, cy, 1);
        uint256 inv = _inverse(z);
        return (mulmod(x, inv, P), mulmod(y, inv, P));
    }

    function _add(uint256 x1, uint256 y1, uint256 z1, uint256 x2, uint256 y2, uint256 z2)
        private
        pure
        returns (uint256 x3, uint256 y3, uint256 z3)
    {
        uint256 a = mulmod(z1, z2, P);
        uint256 b = mulmod(a, a, P);
        uint256 c = mulmod(x1, x2, P);
        uint256 d = mulmod(y1, y2, P);
        uint256 e = mulmod(D, mulmod(c, d, P), P);
        uint256 f = addmod(b, P - e, P);
        uint256 g = addmod(b, e, P);
        uint256 t = mulmod(addmod(x1, y1, P), addmod(x2, y2, P), P);
        t = addmod(t, addmod(P - c, P - d, P), P);
        x3 = mulmod(mulmod(a, f, P), t, P);
        y3 = mulmod(mulmod(a, g, P), addmod(d, P - mulmod(A, c, P), P), P);
        z3 = mulmod(f, g, P);
    }

    function _inverse(uint256 v) private view returns (uint256) {
        (bool ok, bytes memory out) = address(5).staticcall(abi.encode(32, 32, 32, v, P - 2, P));
        if (!ok || out.length != 32) revert InverseFailed();
        return abi.decode(out, (uint256));
    }
}
