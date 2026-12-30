pragma circom 2.1.6;
include "note.circom";
// Splits one hidden note into two hidden notes of the same deposit.
template Split() {
    signal input domain, Ax, Ay, nullifier, X1, Y1, X2, Y2;
    signal input bal, did, nk, r, R8x, R8y, S, bal1, nk1, r1, nk2, r2;
    component old = OwnedNote();
    old.signed <== 1; old.domain <== domain; old.Ax <== Ax; old.Ay <== Ay; old.nullifier <== nullifier;
    old.bal <== bal; old.did <== did; old.nk <== nk; old.r <== r;
    old.R8x <== R8x; old.R8y <== R8y; old.S <== S;
    component a = Note();
    a.bal <== bal1; a.did <== did; a.nk <== nk1; a.r <== r1;
    a.x === X1; a.y === Y1;
    component b = Note();
    b.bal <== bal - bal1; b.did <== did; b.nk <== nk2; b.r <== r2;
    b.x === X2; b.y === Y2;
}
component main {public [domain, Ax, Ay, nullifier, X1, Y1, X2, Y2]} = Split();
