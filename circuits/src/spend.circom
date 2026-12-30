pragma circom 2.1.6;
include "note.circom";
// Pays at most `cmax` from a hidden signed note and commits to the remainder.
// The operator adds the unused part back onto (Nx, Ny) and signs the result.
template Spend() {
    signal input domain, Ax, Ay, cmax, nullifier, Nx, Ny;
    signal input bal, did, nk, r, R8x, R8y, S, nk2, r2;
    component old = OwnedNote();
    old.signed <== 1; old.domain <== domain; old.Ax <== Ax; old.Ay <== Ay; old.nullifier <== nullifier;
    old.bal <== bal; old.did <== did; old.nk <== nk; old.r <== r;
    old.R8x <== R8x; old.R8y <== R8y; old.S <== S;
    component next = Note();              // range check on bal - cmax blocks overspending
    next.bal <== bal - cmax; next.did <== did; next.nk <== nk2; next.r <== r2;
    next.x === Nx; next.y === Ny;
}
component main {public [domain, Ax, Ay, cmax, nullifier, Nx, Ny]} = Spend();
